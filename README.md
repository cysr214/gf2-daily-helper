# gf2-daily-helper
[![Ask DeepWiki](https://deepwiki.com/badge.svg)](https://deepwiki.com/chesha1/gf2-daily-helper)

> [!IMPORTANT]
> 2026 年 12 月社区签到界面改版，旧的签到接口 `/community/task/sign_in` 已下线（返回 404），
> 本项目已改用 `/community/task/common_sign_in`，并改为「先查任务进度、再补做」的幂等流程。
> 2026 年 5 月 31 日的登录接口 `401` 问题已通过更新接口域名和登录加密方式修复。
> 本项目仍依赖官方社区接口，如果官方后续再次调整接口或加密逻辑，可能需要同步更新代码或配置。

Girls' Frontline 2 Exilium Official Community Check-in Helper

[少前 2 国服官网社区](https://gf2-bbs.exiliumgf.com/)每日任务助手

自动化完成签到、获取积分、兑换物品，部署到云厂商的 serverless 服务上，可以实现全自动完成任务

详细的视频介绍：https://www.bilibili.com/video/BV1vS411A7i5/

> [!CAUTION]
> 使用自动化工具可能导致您的账号被封，请谨慎考虑是否使用  
> 目前没见过有人提到用了被封号，但不排除这种可能  
> 我不怕死，我先用了  

## 执行逻辑
1. 登录并查询签到状态（`/community/task/sign_in_record`），未签到才调用签到接口，重复执行不会报错
2. 读取每日任务进度（`/community/task/get_current_task_list`），只补做未完成的部分：
   浏览 3 个帖子、点赞 3 个帖子（只点没点过赞的，避免误取消）、分享 1 个帖子、设置个性签名
3. 按积分兑换道具：每日限购优先，其次每月限购，积分不够时自动停止

> 2026 年 12 月改版后，签到奖励改为发放到**游戏内邮箱**，签到本身仍给 40 社区积分；
> 积分主要来源变为每日任务，全部完成约 160 积分/天。补签需 150 积分/次，默认不自动补签。

## 使用方法
目前提供 5 种使用方法：
1. [Cloudflare Worker](./docs/cloudflare.md)
2. [AWS Lambda](./docs/aws.md)
3. [华为云 函数工作流（推荐中国大陆用户使用）](./docs/huawei-cloud.md)
4. [GitHub Actions（推荐网络能流畅访问 GitHub 的用户优先使用这个，而不是比较繁琐的华为云，不过需要每 60 天激活一次）](./docs/github-actions.md)
5. [本地运行](./docs/local.md)

所有部署方式都需要配置 `ACCOUNT_NAME`、`PASSWORD` 和 `ENCRYPTION_KEY`，各项含义见 [通用配置说明](./docs/configuration.md)。

阿里云和腾讯云不提供长久免费的 serverless 服务

GCP 对于中国大陆的用户，可能网络不可达

## 有效性
每日助手很依赖这个官方论坛对于每日任务不上难度，不用太多校验手段，所以将来可能会失效

截至 2026 年 12 月 2 日，社区改版后的签到接口已适配完成，实测签到、任务、兑换接口均正常。后续如果官方社区再次调整接口或登录加密逻辑，每日助手可能需要继续更新。

## 未来开发
- [ ] 浏览器插件
- [ ] 外服官方社区
