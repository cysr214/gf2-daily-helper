// huawei cloud FunctionGraph entrypoint
// Build as a Node 18 CommonJS bundle for FunctionGraph's index.handler loader.
//
// 环境变量读取说明：FunctionGraph 事件函数的自定义环境变量通过 context.getUserData(key) 获取，
// 同时兼容 process.env（本地调试 / 其他运行环境）。

import crypto from 'node:crypto';
import { loginPayload, dailyTaskOptions, DailyTask } from './service.js';

interface functionGraphContext {
    getUserData?: (key: string) => string | undefined;
    getRequestID?: () => string;
    getLogger?: () => { info: (message: string) => void; error: (message: string) => void };
}

function readEnv(context: functionGraphContext, key: string): string {
    const fromProcess = process.env[key];
    if (fromProcess) {
        return fromProcess;
    }
    try {
        return (context?.getUserData?.(key) as string) ?? '';
    } catch {
        return '';
    }
}

export async function handler(event: unknown, context: functionGraphContext) {
    const requestId = context?.getRequestID?.() ?? '-';
    console.log(`[start] request_id=${requestId}`);

    const accountName = readEnv(context, 'ACCOUNT_NAME');
    const password = readEnv(context, 'PASSWORD');
    const encryptionKey = readEnv(context, 'ENCRYPTION_KEY');

    const missing = [
        ['ACCOUNT_NAME', accountName],
        ['PASSWORD', password],
        ['ENCRYPTION_KEY', encryptionKey],
    ].filter(([, value]) => !value).map(([key]) => key);

    if (missing.length > 0) {
        // 让函数以失败状态结束，避免"每次都 Success"却什么都没做
        throw new Error(`缺少环境变量: ${missing.join(', ')}`);
    }

    const userPayload: loginPayload = {
        account_name: accountName,
        passwd: crypto.createHash('md5').update(password).digest('hex'),
        encryptKey: encryptionKey,
    };

    const options: dailyTaskOptions = {
        // 补签消耗 150 积分/次，默认关闭；需要时把 SET_AUTO_REPAIR 设为 true
        autoRepair: readEnv(context, 'SET_AUTO_REPAIR') === 'true',
        // 个性签名任务，默认开启；不需签名内容时把 SET_SIGNATURE 设为 false
        setSignature: readEnv(context, 'SET_SIGNATURE') !== 'false',
        signature: readEnv(context, 'SIGNATURE') || undefined,
        // 自动兑换道具，默认开启
        exchange: readEnv(context, 'SET_EXCHANGE') !== 'false',
    };

    const result = await DailyTask(userPayload, options);

    console.log(`[finish] ${JSON.stringify(result)}`);

    return {
        statusCode: 200,
        body: JSON.stringify({ message: 'Success', result }),
    };
}
