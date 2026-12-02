// daily tasks logic
// shared by entrypoints of cloudflare worker, aws lambda, huawei cloud functiongraph and so on
//
// 2026-12 改版说明：
//   1. 官方下线了 /community/task/sign_in（现返回 404），改为 /community/task/common_sign_in
//   2. 新增 /community/task/sign_in_record，可查询今日是否已签到
//   3. 新增 /community/task/get_current_task_list，可读取每日任务进度，实现“先查后做”的幂等流程
//   4. 兑换列表改为动态读取 /community/item/exchange_list（旧的 7、8 号道具已不存在）
//   5. 签到奖励改为发放到游戏内邮箱；签到本身仍给 40 社区积分

import crypto from 'node:crypto';

const API_BASE = 'https://gf2-bbs-api.exiliumgf.com';

// 遇到这些错误码说明登录态失效
const AUTH_ERROR_CODES = [401, 10004, 30003, 30004, 30005];
// 今日已签到
const CODE_ALREADY_SIGNED = 30010;

export interface loginPayload {
    account_name: string;
    passwd: string;
    source?: string;
    encryptKey: string;
}

export interface dailyTaskOptions {
    // 是否自动补签（消耗 150 积分/次，默认关闭）
    autoRepair?: boolean;
    // 是否完成“设置个性签名”任务（默认开启）
    setSignature?: boolean;
    // 签名文案，默认使用内置文案
    signature?: string;
    // 是否自动兑换道具（默认开启）
    exchange?: boolean;
}

export interface dailyTaskResult {
    sign: 'signed' | 'already' | 'unknown';
    tasks: { name: string; before: number; max: number; after: number | null }[];
    exchanged: string[];
    score: number | null;
}

interface apiEnvelope<T> {
    Code: number;
    Message: string;
    data: T;
}

interface signRecord {
    now_time?: string;
    score?: number;
    normal?: {
        today_signed: boolean;
        signed_count: number;
        total_days: number;
        repair_remain: number;
        repair_count: number;
        can_repair: boolean;
    };
    limited?: {
        start_time?: string;
        end_time?: string;
        detail?: { today_signed: boolean; signed_count: number };
    } | null;
}

interface taskItem {
    task_name: string;
    task_context: string;
    complete_count: number;
    max_complete_count: number;
}

interface taskList {
    daily_task: taskItem[];
    more_task: taskItem[];
}

interface topicItem {
    topic_id: number;
    is_like: boolean;
    is_author: boolean;
}

interface exchangeItem {
    exchange_id: number;
    item_name: string;
    item_count: number;
    use_score: number;
    exchange_count: number;
    max_exchange_count: number;
    cycle: string;
}

export class ApiError extends Error {
    readonly code: number;
    readonly path: string;

    constructor(code: number, message: string, path: string) {
        super(`${path} -> Code ${code}: ${message}`);
        this.name = 'ApiError';
        this.code = code;
        this.path = path;
    }
}

function encryptData(t: string, key: string): string {
    const iv = key;

    const cipher = crypto.createCipheriv(
        'aes-128-cbc',
        Buffer.from(key, 'utf8'),
        Buffer.from(iv, 'utf8')
    );

    let encrypted = cipher.update(t, 'utf8', 'hex');
    encrypted += cipher.final('hex');

    const base64 = Buffer.from(encrypted, 'hex').toString('base64');

    return base64
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
}

function delay(ms: number): Promise<void> {
    return new Promise(function (resolve: () => void): void {
        setTimeout(resolve, ms);
    });
}

// 返回原始响应，由调用方决定如何处理非 0 的 Code
async function request<T>(
    method: 'GET' | 'POST',
    path: string,
    options: { token?: string; body?: unknown } = {}
): Promise<apiEnvelope<T>> {
    if (typeof fetch !== 'function') {
        throw new Error('当前运行时不支持 fetch，请把函数运行时升级到 Node.js 18 或以上');
    }

    const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'Accept': 'application/json'
    };
    if (options.token) {
        headers['Authorization'] = options.token;
    }

    const response = await fetch(API_BASE + path, {
        method,
        headers,
        body: method === 'GET' ? undefined : JSON.stringify(options.body ?? {})
    });

    const text = await response.text();

    let parsed: apiEnvelope<T>;
    try {
        parsed = JSON.parse(text) as apiEnvelope<T>;
    } catch {
        throw new ApiError(response.status, `非 JSON 响应: ${text.slice(0, 120)}`, path);
    }

    if (typeof parsed.Code !== 'number') {
        throw new ApiError(response.status, `响应缺少 Code 字段: ${text.slice(0, 120)}`, path);
    }

    return parsed;
}

// Code 非 0 时抛出异常
async function requestOk<T>(
    method: 'GET' | 'POST',
    path: string,
    options: { token?: string; body?: unknown } = {}
): Promise<T> {
    const result = await request<T>(method, path, options);
    if (result.Code !== 0) {
        throw new ApiError(result.Code, result.Message, path);
    }
    return result.data;
}

// 登录，然后提取出 jwt
async function Login(payload: loginPayload): Promise<string> {
    // 检查是否是邮箱
    const source = payload.account_name.indexOf('@') === -1 ? 'phone' : 'mail';

    const data = await requestOk<{ account: { token: string } }>('POST', '/login/account', {
        body: {
            account_name: encryptData(payload.account_name, payload.encryptKey),
            passwd: encryptData(payload.passwd, payload.encryptKey),
            source
        }
    });

    const token = data?.account?.token;
    if (!token) {
        throw new Error('登录失败：接口没有返回 token');
    }
    console.log('[login] success');
    return token;
}

// 查询签到状态
async function GetSignRecord(token: string): Promise<signRecord> {
    return requestOk<signRecord>('POST', '/community/task/sign_in_record', { token });
}

// 每日签到
// 签到奖励发放到游戏内邮箱，同时 +40 社区积分
async function SignIn(token: string): Promise<'signed' | 'already'> {
    const result = await request<null>('POST', '/community/task/common_sign_in', { token });

    if (result.Code === 0) {
        console.log('[sign_in] signed');
        return 'signed';
    }
    if (result.Code === CODE_ALREADY_SIGNED) {
        console.log('[sign_in] already signed today');
        return 'already';
    }
    throw new ApiError(result.Code, result.Message, '/community/task/common_sign_in');
}

// 补签（消耗积分），默认不启用
async function RepairSignIn(token: string): Promise<void> {
    await requestOk<unknown>('POST', '/community/task/sign_in_repair', { token });
    console.log('[sign_in_repair] success');
}

// 读取每日任务进度
async function GetTaskList(token: string): Promise<taskList> {
    const data = await requestOk<taskList>('GET', '/community/task/get_current_task_list', { token });
    return {
        daily_task: data?.daily_task ?? [],
        more_task: data?.more_task ?? []
    };
}

function taskNeed(tasks: taskItem[], name: string): { need: number; item: taskItem | null } {
    const item = tasks.find(t => t.task_name.includes(name)) ?? null;
    if (!item) {
        return { need: 0, item: null };
    }
    const need = Math.max(0, item.max_complete_count - item.complete_count);
    return { need, item };
}

// 获取最新发布的帖子，过滤掉自己发布的帖子
async function GetTopicList(token: string): Promise<topicItem[]> {
    const data = await requestOk<{ list: topicItem[] }>(
        'GET',
        '/community/topic/list?sort_type=2&category_id=1&query_type=1&last_tid=0',
        { token }
    );
    const list = data?.list ?? [];
    return list.filter(item => !item.is_author);
}

// 浏览帖子
async function ViewTopic(topicId: number, token: string): Promise<void> {
    await requestOk<unknown>('GET', `/community/topic/${topicId}?id=${topicId}`, { token });
}

// 点赞帖子（注意：该接口是 toggle，已点赞的帖子会被取消点赞）
async function LikeTopic(topicId: number, token: string): Promise<void> {
    await requestOk<unknown>('GET', `/community/topic/like/${topicId}?id=${topicId}`, { token });
}

// 分享帖子
async function ShareTopic(topicId: number, token: string): Promise<void> {
    await requestOk<unknown>('GET', `/community/topic/share/${topicId}?id=${topicId}`, { token });
}

// 修改个性签名
// member/modify 需要提交完整资料，但只读字段必须剔除，否则会被后端判为非法修改
async function SetSignature(signature: string, token: string): Promise<void> {
    const info = await requestOk<{ user: Record<string, unknown> }>('POST', '/community/member/info', { token });
    const user = info?.user ?? {};

    // 这份剔除名单是实测通过的：保留 uid、nick_name、avatar 等字段，只去掉只读的数值/状态字段
    const readOnly = new Set([
        'exp', 'level', 'next_lv_exp', 'score', 'likes', 'fans', 'follows', 'favor_num',
        'ip_location', 'is_admin', 'auth_type', 'vip',
        'game_uid', 'game_nick_name', 'game_commander_level', 'endless_floor', 'endless_rank'
    ]);

    const body: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(user)) {
        if (!readOnly.has(key)) {
            body[key] = value;
        }
    }
    body.signature = signature;

    await requestOk<unknown>('POST', '/community/member/modify', { token, body });
    console.log('[signature] updated');
}

async function GetExchangeList(token: string): Promise<exchangeItem[]> {
    const data = await requestOk<{ list: exchangeItem[] }>('GET', '/community/item/exchange_list', { token });
    return data?.list ?? [];
}

async function ExchangeItem(exchangeId: number, token: string): Promise<void> {
    await requestOk<unknown>('POST', '/community/item/exchange', { token, body: { exchange_id: exchangeId } });
}

// 兑换顺序：每日限购优先，其次每月、每年、终生；同一周期内先换便宜的，能换更多份
const CYCLE_ORDER: Record<string, number> = { day: 0, month: 1, year: 2, life: 3 };

async function ExchangeAll(token: string): Promise<string[]> {
    const list = await GetExchangeList(token);
    const plan = list
        .filter(item => item.exchange_count < item.max_exchange_count)
        .sort((a, b) =>
            (CYCLE_ORDER[a.cycle] ?? 9) - (CYCLE_ORDER[b.cycle] ?? 9) ||
            a.use_score - b.use_score ||
            a.exchange_id - b.exchange_id
        );

    const exchanged: string[] = [];

    for (const item of plan) {
        // 每换一次都要重新判断，因为积分可能已经不够了
        let bought = 0;
        while (item.exchange_count + bought < item.max_exchange_count) {
            try {
                await ExchangeItem(item.exchange_id, token);
                bought += 1;
                exchanged.push(`${item.item_name}x${item.item_count}`);
                console.log(`[exchange] ${item.item_name} x${item.item_count} (${item.use_score} 积分)`);
            } catch (error) {
                // 30005 = 积分不足 / 已达上限，停止该项即可
                if (error instanceof ApiError) {
                    console.log(`[exchange] stop ${item.item_name}: ${error.message}`);
                    break;
                }
                throw error;
            }
            await delay(400);
        }
    }

    return exchanged;
}

async function CompleteTasks(token: string): Promise<dailyTaskResult['tasks']> {
    const before = await GetTaskList(token);
    const summary: dailyTaskResult['tasks'] = [
        ...before.daily_task.map(t => ({ name: t.task_name, before: t.complete_count, max: t.max_complete_count, after: null as number | null })),
        ...before.more_task.map(t => ({ name: t.task_name, before: t.complete_count, max: t.max_complete_count, after: null as number | null }))
    ];

    const topics = await GetTopicList(token);
    if (topics.length === 0) {
        console.log('[topic] no candidates');
        return summary;
    }

    let cursor = 0;
    const nextTopic = (): topicItem | null => (cursor < topics.length ? topics[cursor++] : null);

    // 浏览帖子
    const view = taskNeed(before.daily_task, '浏览');
    for (let i = 0; i < view.need; i += 1) {
        const topic = nextTopic();
        if (!topic) {
            break;
        }
        try {
            await ViewTopic(topic.topic_id, token);
            console.log(`[view] ${topic.topic_id}`);
        } catch (error) {
            console.log(`[view] ${topic.topic_id} failed: ${error instanceof Error ? error.message : error}`);
        }
        await delay(400);
    }

    // 点赞帖子：只点赞还没点过赞的，避免 toggle 误取消
    const like = taskNeed(before.daily_task, '点赞');
    const likeCandidates = topics.filter(item => item.is_like === false);
    for (let i = 0; i < like.need && i < likeCandidates.length; i += 1) {
        const topic = likeCandidates[i];
        try {
            await LikeTopic(topic.topic_id, token);
            console.log(`[like] ${topic.topic_id}`);
        } catch (error) {
            console.log(`[like] ${topic.topic_id} failed: ${error instanceof Error ? error.message : error}`);
        }
        await delay(400);
    }

    // 分享帖子
    const share = taskNeed(before.daily_task, '分享');
    for (let i = 0; i < share.need; i += 1) {
        const topic = nextTopic() ?? topics[0];
        try {
            await ShareTopic(topic.topic_id, token);
            console.log(`[share] ${topic.topic_id}`);
        } catch (error) {
            console.log(`[share] ${topic.topic_id} failed: ${error instanceof Error ? error.message : error}`);
        }
        await delay(400);
    }

    // 再读一次任务进度，回填结果
    const after = await GetTaskList(token);
    for (const row of summary) {
        const hit = after.daily_task.find(t => t.task_name === row.name)
            ?? after.more_task.find(t => t.task_name === row.name);
        if (hit) {
            row.after = hit.complete_count;
        }
    }

    return summary;
}

export async function DailyTask(
    userPayload: loginPayload,
    options: dailyTaskOptions = {}
): Promise<dailyTaskResult> {
    const config: Required<dailyTaskOptions> = {
        autoRepair: options.autoRepair ?? false,
        setSignature: options.setSignature ?? true,
        signature: options.signature ?? '自动签到中，勿念',
        exchange: options.exchange ?? true
    };

    console.log('Start daily tasks');

    // 登录失败直接抛错，让云函数（尤其是华为云）能记录一次失败
    const token = await Login(userPayload);

    // 1. 签到状态
    let signStatus: dailyTaskResult['sign'] = 'unknown';
    let record: signRecord | null = null;
    try {
        record = await GetSignRecord(token);
        console.log(`[sign_in_record] today_signed=${record?.normal?.today_signed} signed_count=${record?.normal?.signed_count} score=${record?.score}`);
    } catch (error) {
        console.log(`[sign_in_record] failed: ${error instanceof Error ? error.message : error}`);
    }

    // 2. 签到
    try {
        if (record?.normal?.today_signed) {
            signStatus = 'already';
            console.log('[sign_in] skip, already signed');
        } else {
            signStatus = await SignIn(token);
        }
    } catch (error) {
        console.log(`[sign_in] failed: ${error instanceof Error ? error.message : error}`);
    }

    // 3. 可选的补签
    if (config.autoRepair) {
        try {
            const latest = await GetSignRecord(token);
            if (latest?.normal?.can_repair) {
                await RepairSignIn(token);
            }
        } catch (error) {
            console.log(`[sign_in_repair] failed: ${error instanceof Error ? error.message : error}`);
        }
    }

    // 4. 每日任务
    let tasks: dailyTaskResult['tasks'] = [];
    try {
        tasks = await CompleteTasks(token);
        console.log('[tasks] ' + tasks.map(t => `${t.name} ${t.after ?? t.before}/${t.max}`).join(' | '));
    } catch (error) {
        console.log(`[tasks] failed: ${error instanceof Error ? error.message : error}`);
    }

    // 5. 个性签名任务（任务每日刷新，签名本身没有冷却）
    if (config.setSignature) {
        const sigTask = tasks.find(t => t.name.includes('签名'));
        const done = sigTask ? (sigTask.after ?? sigTask.before) >= sigTask.max : true;
        if (!done) {
            try {
                await SetSignature(config.signature, token);
                if (sigTask) {
                    sigTask.after = sigTask.max;
                }
            } catch (error) {
                console.log(`[signature] failed: ${error instanceof Error ? error.message : error}`);
            }
        }
    }

    // 6. 用积分兑换物品
    let exchanged: string[] = [];
    if (config.exchange) {
        try {
            exchanged = await ExchangeAll(token);
        } catch (error) {
            console.log(`[exchange] failed: ${error instanceof Error ? error.message : error}`);
        }
    }

    // 7. 最终积分
    let score: number | null = null;
    try {
        const latest = await GetSignRecord(token);
        score = typeof latest?.score === 'number' ? latest.score : null;
    } catch {
        // 忽略
    }
    console.log(`[done] sign=${signStatus} score=${score ?? 'unknown'} exchanged=${exchanged.length}`);

    return { sign: signStatus, tasks, exchanged, score };
}

// 供入口文件判断错误类型
export function isAuthError(error: unknown): boolean {
    return error instanceof ApiError && AUTH_ERROR_CODES.includes(error.code);
}
