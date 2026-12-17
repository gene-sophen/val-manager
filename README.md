# VAL MANAGER

全栈 TypeScript Monorepo 架构的《无畏契约》职业俱乐部执教模拟游戏：组建五人阵容、执行七图 BP 与特工搭配、实时指挥九图空间推演与战术暂停，完成跨年教练生涯与 2027 赛年征战。

## 环境要求

- **Node.js >= 26.0.0**（使用内置 TypeScript 执行、`node:sqlite` 与 `node:worker_threads`，后端零外部运行时依赖）
- **npm**（通过 `workspaces` 管理 `packages/*` 与 `apps/*`）

## 架构概览

```text
val-manager/
├── packages/
│   ├── shared/       # 共享类型、卡牌与地图元数据、确定性 RNG
│   ├── engine/       # 九图空间推演引擎、预烘焙地图网格、经济/回合状态机
│   └── game-core/    # 赛年赛程、开包建队、阶段备战、动态事件、地图 BP、成长与复盘
├── apps/
│   ├── server/       # Node 26 HTTP API 服务（node:sqlite WAL、Worker Pool、认证与幂等）
│   └── web/          # React 19 + Vite 6 + TypeScript 单页前端（含战术 2D 回放画布）
├── deploy/           # Docker、Nginx、systemd 服务、自动化备份脚本与 PostgreSQL 参考表结构
├── tools/            # 地图预烘焙（prebake）与数值平衡 CLI（balance）
├── 数据源/ & 引擎/   # 选手卡库与特工技能表
└── 素材库/           # 运行时静态资源（选手半身像、钻卡素材、队伍logo、英雄头像、地图风格、地图官方）
```

## 快速开始

```bash
# 1. 安装依赖
npm ci

# 2. 构建前端 SPA（输出至 apps/web/dist）
npm run build:web

# 3. 启动全栈服务（同时提供 /api/*、/assets/* 与 React SPA）
npm run start:server
```

默认监听 `http://127.0.0.1:3001`。开发前端时可在另一终端运行：

```bash
npm --workspace @val-manager/web run dev
```

## 常用脚本

| 命令 | 说明 |
|---|---|
| `npm run start:server` | 启动 Node 26 后端与静态资源服务 |
| `npm run build:web` | 类型检查并构建 `apps/web/dist` |
| `npm run typecheck` | 全仓库 TypeScript 类型检查（`packages/*`、`apps/server`、`apps/web`） |
| `npm run test:m1` | 运行核心层测试（`shared` / `engine` / `game-core`） |
| `npm run test:m2` | 运行服务端 E2E 与并发/安全测试（`apps/server`） |
| `npm run test:all` | 运行全栈所有单元测试与 E2E 测试 |
| `npm run prebake` | 重新预烘焙九图空间寻路与视线网格 |
| `npm run balance` | 运行数值与阵容平衡回归评估 |
| `npm run check:layout` | 校验遗留静态资源与目录结构完整性 |

## 环境变量

| 变量 | 默认值 | 说明 |
|---|---|---|
| `NODE_ENV` | `development` | 设为 `production` 时强制校验 `AUTH_SECRET` 且隐藏内部 500 错误细节 |
| `PORT` | `3001` | HTTP 监听端口 |
| `HOST` | `127.0.0.1` | HTTP 绑定地址（容器环境建议 `0.0.0.0`） |
| `DB_PATH` | `data/val-manager.sqlite` | SQLite 数据库文件路径（WAL 模式） |
| `AUTH_SECRET` | 开发占位值 | 令牌签名密钥；**生产环境必填且长度 >= 32 字符**，否则拒绝启动 |
| `WORKER_COUNT` | `2` | 空间推演 Worker 线程池大小（正整数） |
| `TRUST_PROXY` | `0` | 设为 `1` / `true` 时仅对可信回环/内网反代解析 `X-Forwarded-For` / `X-Real-IP` |
| `CORS_ORIGIN` | `*` | `Access-Control-Allow-Origin` 响应头 |

## 部署与自托管

### Docker Compose

```bash
export AUTH_SECRET="$(openssl rand -hex 32)"
docker compose -f deploy/docker-compose.yml up -d --build
```

默认由 Nginx 在 `8080` 端口对外提供服务（可通过 `HTTP_PORT` 调整），内置只读运行时素材挂载、安全响应头与 API 限流，并将 SQLite 数据持久化到 `val_manager_data` 卷。

### Linux systemd + Nginx 一键部署

在 Ubuntu / Debian 服务器上执行（自动安装 Node 26、创建专用 `valmanager` 用户、配置 systemd 服务与每日 SQLite 定时备份、接入 Nginx 反代）：

```bash
sudo DOMAIN=your.domain.com bash /opt/val-manager/deploy/server-setup.sh
```

数据库在线备份脚本见 [deploy/backup-db.sh](deploy/backup-db.sh)，未来多实例扩展参考表结构见 [deploy/schema.postgres.sql](deploy/schema.postgres.sql)。

## 历史版本与设计文档

- 旧版 v0.26 纯前端 PWA 原型与历史资料保留在 `设计文档/UI原型/complete-prototype-01/` 与 `归档/`（支持通过 `POST /api/career/import-legacy` 将 v0.26 备份无损导入云端生涯）。
- 目录导航与历史设计文档见 [docs/PROJECT_LAYOUT.md](docs/PROJECT_LAYOUT.md)。
