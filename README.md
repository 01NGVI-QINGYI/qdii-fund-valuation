# 美股基金估值宝

一个面向 QDII / 海外基金的持仓穿透估值网站。项目根据基金最新披露的重仓股、实时行情与汇率，自行估算盘前、常规盘、盘后和美股隔夜时段的净值变化。

- 在线网站：https://01ngvi-qingyi.github.io/qdii-fund-valuation/
- API 状态：https://qdii-fund-valuation-api.qdii-desk.workers.dev/api/health

## 功能

- QDII 基金搜索与自选管理
- 持仓穿透估值及覆盖度提示
- 美股、港股、日股与 A 股行情匹配
- 纳斯达克 23/5 交易时段及美东交易日归属
- 人民币汇率影响估算
- 基金收益、净值曲线和持仓明细
- 深色主题、响应式布局与 CSV 导出
- 加载骨架与进度反馈、排序和弹层过渡，支持系统减少动态效果设置

## 技术架构

- 前端：原生 HTML、CSS、JavaScript，由 GitHub Pages 托管
- 后端：Cloudflare Workers，按免费计划运行
- 持久化：Cloudflare D1 保存盘中采样曲线
- 数据：天天基金、腾讯财经、新浪财经与东方财富备用行情
- 部署：GitHub Actions 自动更新 Pages；Worker 使用 Wrangler 部署

`npm run build` 会生成 `_site/`，并给样式和脚本统一附加内容版本号，避免发布后混用新旧缓存。Pages 发布时会自动执行。

## 本地运行

```bash
git clone https://github.com/01NGVI-QINGYI/qdii-fund-valuation.git
cd qdii-fund-valuation
npm start
```

打开 http://127.0.0.1:5178 。项目无第三方运行时依赖。

本地预览 Cloudflare Worker：

```bash
npm run cf:d1:migrate:local
npm run cf:dev
```

首次部署 Worker 需要登录 Cloudflare、创建 D1 数据库并将数据库 ID 写入 `wrangler.jsonc`。以后可用 `npm run cf:deploy` 更新 Worker，数据库结构变更用 `npm run cf:d1:migrate:remote` 应用。

```bash
npm test          # 不依赖外部行情的估值回归测试
npm run selftest  # 数据源自检（需要联网）
npm run uitest    # 浏览器交互测试
```

## 说明

基金持仓来自定期报告，可能存在披露延迟、调仓误差和未覆盖资产。覆盖度是已取得有效行情的重仓权重占已披露重仓权重的比例，不是对整个基金的覆盖率。无有效行情时不显示估值；刷新失败保留上次净值，但不把旧估值计入今日盈亏。估值所得不是基金管理人公布的净值。所有估值仅供学习与研究，不构成投资建议。

## 开源许可

本项目由 **01NGVI-QINGYI** 开发，采用 [Apache License 2.0](LICENSE) 开源。

使用、修改或再发布本项目及其衍生作品时，请遵守许可证并保留 `LICENSE`、版权声明及 [NOTICE](NOTICE) 中的作者来源信息。
