# 相册迁移核对 · TOS 7 单 Deb

应用 ID 为 `phototransfercheck`，版本为 `1.0.0`。用 Python 3.10 或更新版本，在项目根目录运行。只用标准库，命令不会启动服务、安装软件、签名、联网或发布。

```sh
python packaging/build.py
python packaging/build.py --verify
python -B packaging/test_build.py
```

默认写入 `packaging/dist/CANDIDATE/`，每个架构一个 `.deb` 和一个同名 `.deb.sha256`。候选包的 `Maintainer` 仅含发布者名称，附有 `X-Local-Build: CANDIDATE` 标记，省略仓库和维护邮箱。**仅用于本地检查，不能提交。**

| TOS 架构 | Debian 架构 | 文件名 |
| --- | --- | --- |
| x86_64 | amd64 | `phototransfercheck_x86_64.deb` |
| aarch64 | arm64 | `phototransfercheck_aarch64.deb` |

打包使用明确的静态资源清单。脚本为无解释器声明的服务源码补上 Python 解释器行，统一文本为 UTF-8 无 BOM 和 LF，固定归档顺序、时间、权限和属主。两个架构共用 Python 源码，仅平台元数据不同。`--verify` 只读现有文件，用当前源码和同一组参数在内存重建后逐字节比对，同时读取 ar、tar、内层 WebUI、MD5 清单及 SHA-256 旁文件。复现时应保持源码、Python 及其压缩库版本一致。变更源码或新增根目录 `LICENSE` 后须重建。

## 运行边界

| 权限 | 用途 |
| --- | --- |
| TCP 18739，绑定所有 IPv4 接口 | 为桌面浏览器提供静态页面。该 HTTP 端口没有登录校验，只应在可信局域网内开放。 |
| 专用用户和组 `phototransfercheck` | 由 TOS 管理，systemd 以非 root 身份运行，禁用提权。 |
| 应用目录 `/usr/local/phototransfercheck/` | 服务读取程序和静态文件。未创建 data、logs 目录，服务单元中带减号的可选路径缺失时忽略。 |
| 共享文件夹、外连及额外应用依赖均无 | 在客户端先挂载目录。用户在浏览器选取文件夹，浏览器读取文件计算 SHA-256。应用服务不接收照片、目录清单或报告。 |

`webui.bz2` 的根级含 `index.html`。同一批静态文件直接安装至 `bin/web/`，由 dpkg 跟踪和卸载，安装时无需执行解压或递归删除。只在应用目录提供服务和 Nginx 配置，依赖 TOS 注册集成。脚本不会手工创建或删除系统用户。安装、升级和卸载时的 systemd 操作需在真实 TOS 环境验证。

## 正式构建

获得可公开的项目维护邮箱和公开仓库地址后，用以下 PowerShell 命令从环境变量传入。邮箱会出现在正式包内。构建器检查 GitHub 或 Gitee 的 HTTPS 仓库地址与邮箱格式，拒绝常见占位值。它不会确认邮箱归属、仓库可见性、开发者身份或活动资格。

```powershell
python packaging/build.py --release --repo "$env:PTC_REPO" --email "$env:PTC_EMAIL"
python packaging/build.py --release --repo "$env:PTC_REPO" --email "$env:PTC_EMAIL" --verify
```

产物位于 `packaging/dist/RELEASE/`。用 `--publisher` 指定已确认的公开项目名称，会同时写入商店信息和安装包的维护者字段。可以用 `--platform x86_64` 或 `--platform aarch64` 只构建一个架构。使用 `--verify` 时传入与构建相同的参数。

1. 确认应用 ID 未占用、开发者邮箱已验证、仓库账号启用双重认证、仓库公开且 README 与权限说明完整。核实代码分发权利。打包脚本会附上已有的根目录 `LICENSE`。
2. 在有 Debian 工具的环境检查正式包。处理全部 Lintian 错误并核查警告。官方要求的 `/usr/local/` 路径与 Debian 通用规范可能冲突，应记录检查结果并与平台核实。
3. 分别在 x86_64 和 aarch64 的 TOS 7 验证安装、用户和服务注册、启停、升级、卸载、18739 端口冲突、外部打开、Nginx 路由、首次加载和真实目录核对。浏览器使用局域网 HTTP 地址时也须实际核对文件。
4. 仅在获得授权后，将两个正式包及校验文件放入 GitHub 或 Gitee 的公开 Release，建议标签 `v1.0.0`。在开发者平台按架构选择对应的 Deb 提交，经过自动校验和人工审核。发布、审核和激励属于不同流程。

当前候选包使用同一个应用标识。首次发布可只提交已实际测试的一个架构。[开发者平台接口说明](https://help.terra-master.com/en/developer/developer-platform-api)列出了应用 ID 已注册时的冲突错误。若要扩展架构，先确认平台允许的同款关联方式和对应的升级、卸载要求。

```sh
cd packaging/dist/RELEASE
for pkg in phototransfercheck_*.deb; do
    sha256sum -c "$pkg.sha256"
    dpkg-deb -I "$pkg"
    dpkg-deb -c "$pkg"
    lintian "$pkg"
done
```

## 官方资料与需复核之处

- 依据[单包模板](https://github.com/TerraMasterOfficial/app-pkg-tools/tree/main/TOS%207-template-deb-single)、[子类型](https://help.terra-master.com/cn/developer/development-docs/deb-development-specification/subtypes)和[配置字段表](https://help.terra-master.com/cn/developer/development-docs/deb-development-specification/config-ini)，使用 `open_path=true`、`http://${ip}:18739` 和纯数字最低版本 `7.0`。同页速查表写相对路径，[审核标准](https://help.terra-master.com/cn/developer/development-docs/review-standards)又提及 HTTPS。另按 [Nginx 规范](https://help.terra-master.com/cn/developer/development-docs/deb-development-specification/nginx-config)提供 `/phototransfercheck/` 路由。最终入口要以平台预检和实机结果确认。
- [语言文件](https://help.terra-master.com/cn/developer/development-docs/deb-development-specification/app-lang)采用该专页列明的 14 个语种代码。此处是商店元数据，界面语言另由前端决定。
- [权限模型](https://help.terra-master.com/cn/developer/development-docs/permission-model)明确禁止手工建用户，所以[生命周期](https://help.terra-master.com/cn/developer/development-docs/deb-development-specification/lifecycle-scripts)示例中的用户增删操作已省略。另见 [systemd 要求](https://help.terra-master.com/cn/developer/development-docs/deb-development-specification/systemd-service)。
- [Debian 控制字段](https://help.terra-master.com/cn/developer/development-docs/deb-development-specification/debian-control)、[打包与校验](https://help.terra-master.com/cn/developer/development-docs/deb-development-specification/packaging)、[包完整性及双重认证](https://help.terra-master.com/cn/developer/development-docs/package-signing)和[上架流程](https://help.terra-master.com/cn/developer/development-docs/publishing-process)分别说明维护者、校验和与公开发布要求。
