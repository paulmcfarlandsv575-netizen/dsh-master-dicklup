# Dicklup Master（`dsh-master-dicklup`）· 迪乐普总管

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/brand/logo_white.png">
  <source media="(prefers-color-scheme: light)" srcset="./assets/brand/logo_color.png">
  <img src="./assets/brand/logo_color.png" alt="Dicklup Master / 迪乐普总管" width="420">
</picture>

Dicklup Master 是面向 DeepSeek Harness（DSH）的项目总管插件。本仓库是 `1.0.4` 公开发布候选版本的仓库：根目录是可安装的已编译包，`source/` 是与其对应的公开源码快照。

**发布状态（如实快照）：**

- 早先的公开版 `dsh-master-dicklup@1.0.0` 已发布到 npm。本仓库快照准备的是 `1.0.4`，它**尚未发布到 npm**：下文标为“发布后”的 npm 安装与 `npm view` 核对均针对 `1.0.4`，在维护者真正发布前不会成功。
- 本快照未声称运行过 CI，也没有附带 GitHub Actions 工作流。
- 第 7 节展示真实 DSH 宿主上运行本插件的界面截图（独立演示 profile，合成演示数据，非真实项目）；截图、`assets/` 与 `screenshots.json` 随本仓库提供，便于维护者直接核对效果，但不进入 npm tarball。
- 尚未向 awesome-dsh-plugin 提交收录条目或 Pull Request，也未获任何收录确认。

本插件基于 **Frank Zhu** 的 MIT 许可项目 `dsh-master-plugin` v0.2.7 独立分支演进；不是 DeepSeek 官方发行，也不是上游作者的官方发行。

## 1. 它做什么

- 每个项目运行一位**总管会话**：同一时刻只向一个成员派一件任务，完成闸门并验收后才进入下一步。
- 保存**任务记录、闸门、验收与交接信息**，让长项目可以恢复，或转交给新的总管会话继续。
- 在项目内维护 **devlog 与持久化 roadmap**；roadmap 的写入、唤醒和提醒按项目 owner 做门控。
- 在 DSH Web／桌面宿主内提供**原生看板**：看板在宿主界面内渲染，数据来自插件状态。
- 注册公开的 `dlp_*` 工具，供总管会话做回报、读取共享规范和执行带闸门的决定。

本插件包含可运行的实际代码：打包的 tarball 带编译后的 `lib/` JavaScript、Cordis bundle 清单、中英文两份 README、迁移 CLI 文档和许可证文件；它不是纯 README 仓库，也不是只列依赖的元包。

**仓库结构：** 根目录是可安装的已编译包（`package.json`、`lib/**`、`cordis.patch.yml` 和文档）。`source/` 是用于构建根目录包的脱敏公开源码工作区：包含插件运行时源码、打包进主包的 devlog 源码、一个公开冒烟测试、构建脚本及其 README/CONTRIBUTING。`source/` 随仓库提供，便于阅读、构建和贡献，但**不进入** npm tarball。内部任务文件、内部测试以及非公开版本代码和数据不在本仓库内。仓库根目录另有 `assets/`（品牌横幅与第 7 节演示截图）和 `screenshots.json`（截图清单与脱敏记录），仅用于文档展示，不进入 npm tarball。

## 2. 环境要求

- Node.js `>=22.19.0`。
- 版本范围 `>=0.2.1-rc.5 <0.5.0-0` 内的 DSH 宿主（见 `package.json` 的 `engines.dsh`）。这是兼容性声明，不等于承诺范围内每个宿主版本都逐一实测过。
- 一个 DSH Web 或桌面 profile。插件装在 DSH profile 里，不是独立服务器。

## 3. 安装

### 3.1 从 npm 安装（发布后）

```sh
dsh plugin --profile <profile> add dsh-master-dicklup
```

固定版本：

```sh
  dsh plugin --profile <profile> add dsh-master-dicklup@1.0.4
```

**新发布版本的发布冷却说明：** pnpm 默认不会解析发布不足 24 小时的版本。如果 npm 提示版本太新或找不到匹配版本，请等到发布满 24 小时后再试，或明确指定一个更早发布的版本。不要为了提前安装而关闭 pnpm 的全局 release-age 保护；当前行为以 DSH 指南“新发布 npm 版本太新怎么办（release-age wait）”为准。

**先核对是否已发布：** 在 npm 真正发布之前，以上命令只是计划使用的命令，不能当作“现在就能从 npm 安装 `dsh-master-dicklup`”的证据。使用前先核对 registry：

```sh
npm view dsh-master-dicklup version
```

### 3.2 从本仓库检出安装（本地 tarball）

本仓库根目录就是可直接打包的已编译包。检出后生成本地 tarball 并安装：

```sh
npm pack
dsh plugin --profile <profile> add ./dsh-master-dicklup-1.0.4.tgz
```

tarball 自带构建产物，本机不需要再编译。等 GitHub Release 真正附带可下载 tarball 后，下载得到的 `dsh-master-dicklup-1.0.4.tgz` 也可以用同样的 `dsh plugin ... add` 命令安装。本快照不声称已经存在这样的 GitHub Release。

### 3.3 升级与卸载

1. 退出 DSH。
2. 备份 DSH 家目录（`$DSH_HOME`，Windows 下为对应的 profile 目录）。
3. 卸载旧版本，再安装新版本。
4. 重启 DSH，检查插件页或看板。

```sh
dsh plugin --profile <profile> remove dsh-master-dicklup
dsh plugin --profile <profile> add dsh-master-dicklup@1.0.4
```

第二条命令的 npm 形式只在 `1.0.4` 发布后才有效；在那之前请用 §3.2 的本地 tarball 形式（早先的 `1.0.0` 已在 npm 上，但固定安装 `1.0.4` 仍需先发布该版本）。卸载插件**不会**自动删除你的项目状态。清理前请先备份并检查状态目录。

### 3.4 从源码构建与测试（可选）

根目录包无需重新构建即可安装或打包。如果要基于 `source/` 重建（Node.js >= 22.19.0，pnpm 10.28.2）：

```sh
cd source
pnpm install
pnpm typecheck
pnpm test
pnpm build
pnpm assemble
```

`pnpm assemble` 将组装后的发布包写到 `source/dist/dsh-master-dicklup/`（已移除仅工作区使用的 devDependencies）；`npm pack dist/dsh-master-dicklup` 可从该目录生成 tarball。包含的文件见 `source/README.md`，贡献说明见 `source/CONTRIBUTING.md`。准备本快照时，已通过各工具的直接 Node 入口实际运行了类型检查、打包、公开冒烟测试和组装步骤；未声称运行过 CI。

## 4. 配置

**同一个 profile 只装一个版本。** 不要在同一个 DSH profile 里再装本工具集的其他版本。两者会注册同一套 `dlp_*` 工具和 agent preset id，启动时会报 preset 重复或 tool 已注册错误。每个 profile 只保留一个版本。

- 默认的总管／看板工作流不需要另写配置文件。bundle 的 `cordis.patch.yml` 自带一个插件行（id `dsh-master-dicklup`）和两个 preset。需要自定义时，在 profile 的 `cordis.patch.yml` 里写：

  ```yaml
  - id: dsh-master-dicklup
    config:
      stateDir: /your/path/dsh-master-dicklup
      projectMasterPreset: workspace-write
  ```

- 可识别配置项（默认值与包内说明一致）：

  | 字段 | 默认值 | 含义 |
  | --- | --- | --- |
  | `stateDir` | `$DSH_HOME/dsh-master-dicklup` | 状态目录（数据库、文档、备份）。同一时间只由一个 DSH 使用，不要放在网络盘或同步盘。 |
  | `projectMasterPreset` | `workspace-write` | 项目总管会话的权限 preset。 |
  | `scheduleEverySeconds` | `21600` | 每位总管的定时巡检间隔（秒）；`0` 表示关闭。 |
  | `idleGraceMs` | `120000` | 成员回合结束但超过这么长时间没有回报时，提醒总管。 |
  | `directToMember` | `true` | 是否允许用户直接找成员会话，由插件转达。 |
  | `secretPaths` | `[$DSH_HOME/logs]` | 只允许总管读取的目录。 |
  | `memberModels.allowed` | 未设置 | 总管可为成员选择的模型。 |
  | `legacy` | auto | 旧全局总管模式：`off` / `active` / `archived`。 |

- 如果旧 profile 用的是更早的包身份，先按旧包名卸载；卸载不会删除状态。若还要把状态换到新目录，可参考本包附带的迁移 CLI：

  ```sh
  dsh-master-dicklup-migrate --help
  ```

  该 CLI 默认 dry-run（只读清点）；加 `--apply` 才放置文件；只复制不删除，并校验数据库完整性、各表行数、schema 版本和文档树哈希。对重要 profile 执行前先看 `--help` 和清点结果。不要把凭据或其他无关 DSH 状态复制进问题单或公开 issue。

- 在 DSH 界面内打开项目看板即可。插件的客户端注入到 DSH 标准侧栏／工作区／会话界面，不另起 Web 应用，也不需要单独登录。

## 5. 状态与隐私

- 插件的工作状态保存在本机：共享状态目录为 `$DSH_HOME/dsh-master-dicklup`，项目级文件在项目的 `.dsh-master-dicklup` 目录。可能包含看板数据、任务、devlog、roadmap、规范和报告。
- 浏览器界面调用的是**你自己的 DSH 宿主**提供的同源看板接口。源码与包中不包含把状态、看板或 devlog 发送到作者运营服务器的遥测。
- 对外分享时注意：不要公开 DSH profile、凭据、API Key、`.dsh-master-dicklup` 目录，或含私有项目信息的看板导出和截图。
- 静态扫描器和 DSH 权限标签可能显示文件读写、环境变量读取、子进程或网络访问等能力。标签只说明代码“可能能做什么”，不是安全评级或安全保证。安装任何社区插件前，请自行查看代码和 DSH 权限说明。

## 6. 与上游的关系及主要改动

- 本包基于 Frank Zhu 的 `dsh-master-plugin` **v0.2.7**，按 MIT 许可证使用；包内保留原上游 `LICENSE` 文本与归属；分支版权行与声明见 `LICENSE` 和 `NOTICE.md`。
- 本包使用公开身份 **`dsh-master-dicklup`**，运行时工具统一为 `dlp_*`。同一工具集的其他版本另行发布，不在本包内。
- 相对 v0.2.7 的主要改动包括：统一公开身份、总管交接与轮换、带 owner 门控和提醒的持久化 roadmap，以及显式的复制式迁移 CLI。`1.0.1`–`1.0.4` 更新补充了回报唤醒修复、两个 preset 的 `present` 工具、换模型前探活，以及公开版 client 模块 id 修复。版本级摘要见 `CHANGELOG.md`。
- 本仓库还在 `source/` 提供脱敏的公开源码快照，根目录已编译包由该快照构建。内部设计笔记、任务标识与注释、内部测试，以及其他版本或其数据均不包含在 `source/` 中。
- 上游项目已在 npm 独立发布 `dsh-master`（v0.3.0，2026-12-25）。本分支基于 **v0.2.7**，**不声称**包含上游 v0.3.0 的功能，也不复用 `dsh-master` 这个包名。

## 7. 界面截图

以下截图来自真实的 DeepSeek Harness 宿主（`0.4.0-rc.1`）加载本仓库的 `1.0.0` 公开候选包后运行的真实界面，使用独立的临时 profile 与 demo 项目。**演示数据是合成的**：项目名 `demo-project`、任务编号 T901–T904、成员名 `demo-project.writer` / `demo-project.checker`、成员回复与成果内容均为本地模拟回合的测试数据，不代表真实业务项目，也没有调用真实大模型；成员栏显示 `Mock 1 · Mock (demo)`、顶部 token 读数是宿主对模拟回合的记录。截图只包含 DSH 应用窗口，已逐张用视觉复核不含真实项目名、任务号、会话 UUID、绝对路径、用户名、令牌或客户数据，并确认 PNG 仅含 `IHDR+IDAT+IEND`（无文本/EXIF 等附加块）。完整清单、尺寸、字节数、SHA-256 与脱敏限制见 [screenshots.json](./screenshots.json)。

### 7.1 项目总览

![项目总览：demo 项目卡片显示项目目标、各状态任务计数、最近进展，以及带“证据完整”标记的已验收成果](./assets/screenshots/overview.png)

项目总览按项目列出目标、各状态任务计数、最近一条进展与最近一次已验收成果。

### 7.2 看板任务状态与问卡

![看板任务列表：一张带两个选项的等你定问卡，以及待验收、进行中、完成三种状态的任务行](./assets/screenshots/board-stages.png)

看板把任务区分为“等你定 / 待验收 / 进行中 / 完成”。用户待回答的问题以问卡展示，选项来自 `dlp_ask_user`；截图同时展示项目内搜索与按状态/负责人筛选入口。

### 7.3 项目脉搏与进展流

![项目脉搏与进展流：上方汇总目标与任务状态计数，下方按时间列出派活、回报、提问、验收通过事件](./assets/screenshots/progress.png)

项目脉搏汇总目标与各状态任务计数，进展流按时间顺序列出派活、回报、提问与验收通过事件。

### 7.4 社区目录状态

本包尚未向 awesome-dsh-plugin 提交收录条目或 Pull Request，也没有获收录确认；截图是随仓库提供的展示材料，不构成收录声明。awesome-dsh-plugin 的 README 和市场索引由上游生成，本项目不会手改。

## 8. 反馈与安全

- 问题单：`https://github.com/paulmcfarlandsv575-netizen/dsh-master-dicklup/issues`
- 如发现安全问题，不要在公开 issue 里附带有效凭据、profile 内容或私有项目状态；如果该仓库启用了 GitHub 私密漏洞报告，请使用该通道，否则可先开一个不含敏感细节的 issue 询问私下联系渠道。
- 被社区目录收录不等于通过安全审计。请自行阅读代码与权限，需要可复现时固定提交或版本。

## 9. 许可证

MIT。版权归 `迪乐普 dsh-master-dicklup`（Copyright (c) 2026）；上游版权归 Frank Zhu（Copyright (c) 2026）及上游 MIT 许可声明，保留在 [LICENSE](./LICENSE) 中。来源与变更声明见 [NOTICE.md](./NOTICE.md)，版本记录见 [CHANGELOG.md](./CHANGELOG.md)。English: [README.md](./README.md)。
