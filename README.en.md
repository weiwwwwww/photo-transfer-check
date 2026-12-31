# Photo Transfer Check

**Five files on the memory card. Five on the backup. One video is still missing.**

[Run the five-file example](https://weiwwwwww.github.io/photo-transfer-check/#sample) · [Find by content](https://weiwwwwww.github.io/photo-transfer-check/#content) · [Download one offline HTML file](https://github.com/weiwwwwww/photo-transfer-check/releases/download/web-v1.1.0/photo-check.html) · [中文说明](README.md)

**Both drives agree. Are the files still there?** [Check two backups against an earlier list](https://weiwwwwww.github.io/photo-transfer-check/baseline.html#en). The built-in example shows five original files and two identical copies of four. See which video both copies missed.

Choose trusted originals or an earlier v1 inventory, then add both backups. Mix folders and saved inventories as needed. If you have no historical reference, save a list now for your next move. Two current copies alone cannot establish what was missing before. [Matching rules, offline build and tests](baseline/README.md#english)

Compare local directories, mounted NAS shares or two saved inventories in a desktop browser. You can use the app without an account or a server. File selection stays in your browser. The tool reads files and exports reports. It never renames, moves or deletes originals.

![A missing MOV, a changed XMP, a renamed JPG and an extra text file in the demo](assets/review-en.png)

## Compare drives that cannot be connected together

1. On the first machine, select just the **Originals** folder. Choose **Create source manifest** and keep `photo-source.json` outside that folder.
2. On the other machine, use only the **Backup** side. Choose **Create copy manifest** and save `photo-copy.json`. With a single drive bay, you can also switch drives and reopen the page.
3. Open the app on either machine, select **Use a manifest** on each side and click **Compare manifests**. You can also pair a saved manifest with a live directory on either side.

A manifest records one scan. Two identical inventories could have come from the same drive. Check their origin and rescan after changes. JSON includes private paths and digests. Only use manifests you trust.

## Find photos after reorganizing a backup

Select **Find by content**. In the sample, the renamed sunset photo still exists. The missing MOV and the original XMP are nowhere in the backup. Three of the five source paths have matching bytes.

![Three of five source paths match by content, including a renamed photo](assets/contents-en.png)

* Each source path gets one row with a matching destination example, preferring the original path. A match needs the same byte count and SHA-256.
* **Fewer copies** means that fewer paths in the backup hold those bytes. Two source photos with identical bytes can point at the same destination.
* Empty files are skipped in this view. If an unreadable backup file might account for an apparent shortfall, the affected rows are **Uncertain**.
* Use **Compare paths** to look for missing sidecars, extra files and changed folder layouts. Possible moves require a unique, nonempty match on each side with no read failures.

## Inspect the whole report

The CSV includes all rows in the selected view, even with a search or filter active. Reports that use a manifest include `source_basis` and `copy_basis` with `folder` or `manifest` values. Content reports also record counts of observed matching paths. Treat manifests and reports as private.

Use current desktop Chrome or Edge. Test with a small folder first. The app reads browser-visible files in chunks of up to 2 MiB, with the digest computed in a worker. It supports up to 100,000 entries per side and 48 MiB per manifest. A mounted share transfers data over your local network. Keep it available and avoid concurrent changes.

The app cannot check if a file opens correctly, prove that two folders are on independent drives or tell you that a backup is restorable. Verify an independent restore before removing originals.

## From source

Run `python packaging/preview.py photo-check.html` with Python 3.10+ and open the file locally. For a local development server, run `python server.py` and visit [the local page](http://127.0.0.1:18739/). Run the [tests](README.md#开发与测试) with generated files. The browser release is separate from the [TOS 7 installation candidate](packaging/README.md), which still requires on-device validation.
