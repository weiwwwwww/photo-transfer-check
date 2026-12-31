# 两份备份与一份历史清单

[用 5 个文件试一次](https://weiwwwwww.github.io/photo-transfer-check/baseline.html#zh) · [English](#english)

把同一批照片复制到两块盘时，如果最早那次复制就漏掉了一段视频，两份备份可能完全相同。示例中两边都有 `IMG_0381.HEIC`，旧清单还记着 `IMG_0381.MOV`。

1. **历史基准**可选原件目录，或用[原版](https://weiwwwwww.github.io/photo-transfer-check/)或此页保存过的 v1 JSON 清单。没有原件或历史记录时，无法证明此前是否共同漏过文件。
2. **备份 A 和 B** 分别选同层级目录或近期导出的清单。一次只能插一块盘也没关系，每读完一份可以单独保存清单。清单放在扫描目录外，避免下次把它自己也算进去。
3. 点 **开始核对**。先看两边都没找到的内容，再确认只剩单边和同内容副本数减少的行。导出 CSV 包含所有需要复核的行，不受当前分页或筛选影响。请保密保管清单和 CSV。

## 怎样看报告

只以历史记录为准。按字节数和 SHA-256 匹配文件内容，用区分大小写的相对路径解释位置。每行对应一条旧路径，按下面顺序归类。新增文件不会抵消旧文件缺项。

| CSV 状态 | 含义和建议 |
| --- | --- |
| `neither` | 两边均未找到相同内容。先检查原件、历史版本或其他来源。顶部按不同内容计数。 |
| `onlyA`、`onlyB` | 仅在指定的一侧匹配到，先保留这一侧。 |
| `fewer` | 两边都有同内容，但至少一边数量低于历史数量，可能是主动去重。不能据此判断具体少的是哪一条。 |
| `empty` | 旧文件是零字节，只核对原路径，请人工确认。 |
| `relocated` | 内容数量足够，至少一边不在原路径。检查列出的一个候选位置。 |
| `same` | 两边均在原位置匹配，报告导出时跳过。 |

`a_path_changed_content` 和 `b_path_changed_content` 为真时，原路径有字节不同的文件。同内容复用时不同历史行可能指向同一条候选路径。重新编码、修改元数据也会改变字节，未匹配不代表一定丢失。两份清单相同不能证明备份相互独立，也不验证照片能否解码或磁盘能否恢复。

每项支持浏览器返回的 1–100,000 个文件。每份 JSON、导出的差异报告上限各为 48 MiB。读取错误时不会用半份数据做核对。保存的清单包含本机根目录名、相对路径及摘要，CSV 包含相对路径。页面不上传文件。浏览器可能提示“上传文件夹”，请只选择你信任的页面和本机目录。

## English

[Open the offline-capable example](https://weiwwwwww.github.io/photo-transfer-check/baseline.html#en). Use a trusted folder or earlier v1 manifest, then select two matching backup folders or recent manifests. Save inventories outside scanned directories. A snapshot describes the files at scan time. Use independent sources.

Each reference path is checked by byte length and SHA-256. The report distinguishes files missing from both, present in A or B only, fewer copies, empty originals, different locations and matches in place. A missing content count is deduplicated. Duplicate paths with identical content may point to the same example. Editing metadata or re-encoding changes bytes. Added files are outside this check. A match cannot establish successful recovery or media playback.

A scan accepts 1–100,000 files. Each saved list and exported report is limited to 48 MiB. The report contains all findings except matches in place. Manifests include names and fingerprints. Treat both exports as private. No network service or installation is required.

## Build and test

From the repository root, run these commands with Python 3.9+ and Node 20+. Use a desktop browser with folder selection and workers. You can open the resulting single file without a server.

```sh
# 从当前仓库的原版读取器和复核界面生成自包含页面，不覆盖旧版首页。
python baseline/pack.py dist/baseline.html

# 用内置测试执行器检查样例、重复文件、损坏输入、CSV 和十万条边界。
node --test baseline/test.cjs
```

保留为离线副本时请使用构建输出的单个 HTML 文件。版本 1.1.0 的旧下载包仍提供两份清单对比。此页新增的是一份基准与两份备份的比较。
