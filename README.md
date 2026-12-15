# 相册迁移核对 · Photo Transfer Check

相机卡上 5 个文件，备份里也有 5 个。少了一段实况视频，多了一个说明文件，一张照片被改名，修图参数也改过。**点“试用示例文件”就能复现这四处差异**，无需选择个人文件。

用桌面浏览器读取本机或已连接的 NAS 目录。支持中文和英文。应用只核对并导出报告，不会复制、覆盖、重命名或删除所选文件。

## 使用

- **已有单文件版**　用桌面 Chrome 或 Edge 打开生成的 HTML。可断网使用，核对网络共享时仍需保持共享连接。
- **从源码生成单文件版**　在本目录用 Python 3.10 或更新版本运行 `python packaging/preview.py photo-check.html`。它会重新生成指定 HTML，文件中包含脚本、样式和图标。
- **在电脑上启动本地页面**　运行 `python server.py`，打开 [本地页面](http://127.0.0.1:18739/)。退出时按 Ctrl+C。服务默认仅监听本机，使用 Python 标准库。请通过服务访问源码版，直接打开 `web/index.html` 可能无法启动后台计算。
- **TOS 7 测试包**　见[构建方式、权限与待验证清单](packaging/README.md)。当前仅完成本地测试，尚未在目标系统安装验证。

1. 在资源管理器或访达连接共享目录。确认原片和副本指向两个独立的位置。选择对应层级的目录，外层目录名可以不同。
2. 点击“开始核对”。一个后台线程逐个读取文件，每次最多读取 2 MiB 计算 SHA-256。保持驱动器连接，暂停同步与写入。点击停止会丢弃本轮未完成的结果。
3. 逐项展开差异，检查路径、字节数和摘要。搜索和分页只影响屏幕显示，“导出核对表”保存全部结果。任何一侧发生变化后都要重新选择目录。
4. 如果以后要在不连接原片的情况下复查，保存原片清单。也可以只选左边目录后点击“生成原片清单”。下次导入清单并选右边的副本，结果对应清单保存时的原片状态。

## 怎样看结果

| 现象 | 怎样判断 |
| --- | --- |
| 一致 | 相对路径、大小、摘要都一致。路径保留大小写和 Unicode 原始形式。 |
| 内容不同 | 同一路径下字节数或摘要不同，同大小的改动也会被发现。 |
| 副本缺少、额外文件 | 某个相对路径只出现在其中一边。先核对所选目录层级。 |
| 可能改名 | 路径不同，内容相同且非空，两边各只出现一次。重复内容、空文件或本轮有读取失败时不推测改名。 |
| 读取失败 | 本次未能完成核对，检查连接和权限后重新选目录。原片读取失败会禁用原片清单导出。 |
| 关联扩展名 | 例如同一目录里有 IMG_0381.HEIC 和 IMG_0381.MOV，缺少后者时会显示同名文件提示。无法据此认定设备的真实配对关系。 |

每边最多 10 万个文件，清单不超过 48 MiB。超大图库可按年份分开核对。只处理浏览器列出的文件，空目录、隐藏项或权限不足的文件可能不在范围内。核对过程中目录内容可能变化。程序无法识别物理磁盘、判断照片能否解码或校验时间戳和权限。**删除原件前另行确认备份独立、可打开且能恢复。**

## 隐私与部署

浏览器的目录选择器可能将本地读取授权显示为“上传”。本应用在浏览器内计算，页面没有照片、路径、摘要或结果的上传接口。读取 NAS 共享会在电脑和 NAS 间传输所选文件。整个核对过程会读完所有文件，耗时和流量随目录大小增加。

导出的 JSON 包含根目录名、相对路径、大小和摘要。它没有数字签名，只导入可信来源的清单。CSV 为 UTF-8，保留两侧路径和摘要，对可能被电子表格作为公式执行的路径前置单引号。报告和清单均可能泄露文件名，请保存在被核对目录以外的私人位置。

候选 NAS 服务以专用用户运行，提供静态页面，在所有 IPv4 接口监听 18739，使用 HTTP 且未设置登录校验。仅适用于可信局域网，请勿转发到公网。应用服务不自行扫描 NAS、不申请共享目录读写权限。

## English quick start

Run `python packaging/preview.py photo-check.html` and open the generated file in desktop Chrome or Edge. Use the language switch for English. Try the example first. Select matching roots on two independent drives or mounted shares, run the check, then review differences and export the CSV. Select only the originals to save a reusable JSON manifest. Keep manifests private and trusted. Only browser-visible files are checked. Confirm independent recovery before removing originals.

## 开发与测试

应用前端使用原生 JavaScript，服务、单文件生成与打包只依赖 Python 标准库。以下命令在项目根目录运行。

```sh
node --test tests/compare.test.cjs tests/digest.test.cjs
python -B packaging/test_build.py
python packaging/build.py
python packaging/build.py --verify
```

浏览器验收需要 Node.js 可加载 Playwright，并已安装 Chromium 或 Chrome。可设置环境变量 `CHROME_CHANNEL=chrome` 选用 Chrome。命令 `node tests/browser.cjs` 通过临时本机端口测试源码版，使用 `PYTHON` 指定解释器，默认命令为 `python3`。设置 `STANDALONE` 为生成的 HTML 路径会改用同一套用例测试离线版。运行 `python -B tests/package_browser.py` 可解出两个候选包的应用文件逐个复测，不会运行安装脚本。设置 `LONG_DIGEST_TEST=1` 后运行上述 Node.js 单元测试可复核超过 4 GiB 的流式摘要。

以上测试使用构造的样本文件，未涉及真实相册。设备安装、生命周期与共享目录核对仍需在相应 TOS 7 环境中完成。

## 反馈问题

请在仓库的 Issues 中写明浏览器、系统版本、复现步骤和看到的提示。涉及照片、路径或摘要时，可用几份自造的空白样本复现，避免将私人相册和真实清单发到公开讨论。
