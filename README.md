# 层造 LAYERFORGE · 在线 3D 打印报价

手机、电脑浏览器直接打开的在线 3D 打印报价与询价管理系统。

## 线上地址
- 客户报价工具：https://lucahanai.github.io/layerforge-quote/
- 商家后台：https://lucahanai.github.io/layerforge-quote/admin.html
- Cloudflare Worker API：https://layerforge-api.hancyrust.workers.dev

## 功能
- 模型本地解析：支持 STL、OBJ、3MF 多文件上传与拖拽上传，模型文件本身不上传服务器
- 实时 3D 预览：旋转/缩放、视角切换、线框、尺寸标注、颜色预览、单位与方向修正
- 工艺报价：PLA / PETG / ABS / TPU / 光敏树脂，层高、填充、外壁、支撑、数量、批量折扣、加急、运费与起订规则
- 导出：PNG 报价图、A4 PDF 报价单、文字复制与系统分享
- 云端询价闭环：
  - 客户点击「提交询价给商家」后，Worker 使用 D1 中保存的云端价格规则重新算价并入库
  - 客户获得私人进度查询链接（数据库只存查询码哈希，不存原查询码）
  - 商家后台支持状态流转、最终确认价、客户可见说明、内部备注、搜索筛选、CSV 导出与删除无效单
  - 商家后台修改报价标准后直接写入 D1，客户刷新或重新打开网页自动同步
- 安全与限制：管理密码仅存于 Cloudflare Worker Secrets（不写进代码或 Git）；后台 token 仅保存在当前标签页 `sessionStorage`；公开提交接口带 CORS 白名单、IP 哈希限流和请求体积校验。

## 技术架构
- 前端：原生 JavaScript + Three.js + Vite 多页构建（`index.html` 客户端、`admin.html` 商家后台），托管于 GitHub Pages
- 后端：Cloudflare Workers（`worker/index.js`）
- 数据库：Cloudflare D1（`layerforge-quote-db`，迁移文件位于 `migrations/`）

## 本地开发与部署
```bash
npm install
npm run build

# 本地预览 dist/（接口会连接线上 Worker）
python3 -m http.server 4173 --bind 127.0.0.1 --directory dist

# 部署 Worker（需要本机 wrangler 已登录且有权限）
npm run deploy:worker

# 部署静态前端到 GitHub Pages 的 gh-pages 分支
npm run deploy:pages
```

## 数据库迁移与密码轮换
```bash
# 应用远程 D1 迁移
wrangler d1 migrations apply layerforge-quote-db --remote --config wrangler.toml

# 轮换商家后台密码（交互输入新密码，修改后 .secrets.local.json 仅作本机备份需手动同步更新）
wrangler secret put ADMIN_TOKEN --config wrangler.toml
```

本地管理密码保存在 `ADMIN-ACCESS.local.txt` 和 `.secrets.local.json`，两者都已在 `.gitignore` 中排除，切勿提交到仓库或发给客户。

## 重要说明
- 模型几何重量/工时属于估算（界面已注明误差），真实生产仍需商家切片确认。
- 由于模型文件不上传服务器，客户提交后商家仍需通过客户留下的联系方式索取 3D 原文件。
- `workers.dev` 免费域名走 Cloudflare 海外网络；若面向中国大陆客户追求极致稳定性，后续可绑定你自己的域名到 Worker（Workers 自定义域）。
