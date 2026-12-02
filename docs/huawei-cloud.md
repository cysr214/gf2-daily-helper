<h1>华为云部署方法</h1>

关于华为云部署，有详细的视频教程：https://www.bilibili.com/video/BV1vS411A7i5/

华为云函数工作流和 AWS Lambda 类似

到函数工作流界面，函数-函数列表，右上角“创建函数”

类型选择“创建空白函数”，函数类型选择“事件函数”，区域建议选择默认的“华东-上海一”（这一选择影响后面的 cron 表达式）

运行时选择 Node.js 18.15（如果有更加新的 Node.js 的版本请选择更新的版本），然后完成创建

到 [Release 界面](https://github.com/chesha1/gf2-daily-helper/releases)下载 `deploy-huawei-cloud.zip`

在创建好的函数中的“代码”界面右上角，选择“上传自”“Zip文件”，上传刚才下载好的 `deploy-huawei-cloud.zip`

到“设置”界面，“常规设置”中调整“执行超时时间”，**建议设置为 60 秒**（改版后一次执行要顺序完成签到、任务和兑换，请求数变多，默认的 3 秒或 10 秒都容易超时）

在“环境变量”中添加三个环境变量 `ACCOUNT_NAME`、`PASSWORD` 和 `ENCRYPTION_KEY`，含义见 [通用配置说明](./configuration.md)。可选变量 `SET_SIGNATURE`、`SIGNATURE`、`SET_AUTO_REPAIR`、`SET_EXCHANGE` 见同一文档

在“触发器”中“创建触发器”，触发器类型选择“定时触发器”，触发规则选择“Cron表达式”，填写 0 05 05 * * *

## 排查失败

改版后函数在以下情况会以失败状态结束（而不是永远返回 Success），可以直接在函数“监控”页看到错误次数：

- 缺少 `ACCOUNT_NAME` / `PASSWORD` / `ENCRYPTION_KEY` 环境变量
- 登录失败（密码错误、`ENCRYPTION_KEY` 过期）

签到、任务、兑换的中间步骤失败只记录日志、不中断执行，日志关键字：

```text
[login] [sign_in] [view] [like] [share] [signature] [exchange] [done]
```
