# Offline DICOM Viewer · 离线影像阅片器

A browser-based DICOM and NIfTI viewer with multiplanar reconstruction, volume rendering, measurement and registration. The standalone HTML works offline. The interface is in Chinese. For engineering evaluation with authorized, de-identified data only. No diagnostic use.

**[下载 0.0.1 单文件阅片器](https://github.com/Magicalliuning/offline-dicom-viewer/releases/download/v0.0.1/offline-dicom-viewer-0.0.1.html)**　·　[版本说明与校验文件](https://github.com/Magicalliuning/offline-dicom-viewer/releases/tag/v0.0.1)　·　[MIT 许可](LICENSE)

用桌面 Chrome 打开下载的 HTML 文件。无需安装服务器。**本项目仅用于工程验证，未经临床验证或注册，不可用于诊断、分诊、治疗或手术规划。** 请使用经过授权、确认去标识的资料，人工检查像素内是否烧录了身份信息。本项目没有附带医学影像、模型权重或账号配置。

## 快速使用

1. 确认去标识后，选择 DICOM 文件、目录、ZIP 或支持的 NIfTI。打开「导入核对」，查看层数、影像间距和拒读提示。读入成功不能证明检查完整。
2. 在「影像清单」中选单窗、双窗或四窗。滚轮翻层，Shift 加滚轮缩放，左拖平移，灰度图右拖调窗。「两点测距」在画面内点两下，支持导出 CSV。
3. 规则断层可进入「三平面 · 3D」。双击放大单窗，拖动三维画面旋转，Shift 点击反查切面。按住空格暂时隐藏标注。切面叠加与三维显示分别控制。
4. 进入「器官」导入同网格多标签 NIfTI，或在「建模」用区域生长、轮廓插值和画笔编辑。三维窗口可切换体绘制、体素边界和平滑曲面。STL 仅用于示意。
5. 在「随访」选择同一人的后次检查，核对刚体和局部配准、融合或卷帘显示。运动、扫描范围和形变可能造成错位，请回原片确认。

**分批收片**　清单核对检查、序列、参考系、空间位置、实例和帧号。补层后关键帧和测距随原图移动。主窗保留旧快照，保存原进度后再从清单打开三平面。拒读、均匀缺层、切片截短或身份不完整时，需另查可信来源。清单状态在内存中，退出前请导出。导出物可能含原始像素、标识、说明或来源引用，请妥善保管。

## 支持边界

- 支持部分 CT、MR 单帧和增强多帧，以及部分 DR、CR、超声等二维参考对象。支持的编码包括原生像素、部分 RLE、JPEG、JPEG-LS 和 JPEG 2000。多维、私有格式和不规则几何可能被拒绝或只允许逐层显示。
- NIfTI 限受支持的单体积、小端 NIfTI-1 和毫米正交 sform。二维投影可能存在放大误差。像素距离不能直接解释为解剖距离。
- 可手动指定血管起止点。此版本不含 AI 自动多器官分割、自动血管树、病灶检测或 MR 运动修复模型。阈值、曲面和配准结果均需回原图核对。
- 本地文件模式不连接 PACS。源码中的 DICOMweb 功能仅面向另行授权的同源 HTTPS 测试网关，未配置真实医疗机构。上传操作可能传输完整文件头。本项目不提供身份管理、医院部署或审计服务。

## 从源码构建

在 Linux 上使用 Node.js 22.23、npm 10 和 Bash。首次安装从 npm 下载锁定的依赖。之后可以离线构建和测试。

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run build
```

输出为 `dist/offline-dicom-viewer-0.0.1.html` 和 `dist/SHA256SUMS`。下载预构建文件时，把同一版本的两个文件放在同一目录，在 Linux 下运行 `sha256sum -c SHA256SUMS` 检查完整性。

```sh
./scripts/verify.sh --local-only
```

完整验证需要 Chrome。默认尝试系统安装的 Chrome，亦可用环境变量 `CHROME` 指定浏览器可执行文件。测试在内存中生成合成影像，覆盖分批读取、冲突拦截、测距与编辑、曲面网格、CT / MR 浏览器流程和离线请求检查。测试不能证明医学准确性。

## 代码与许可

- [DICOM 读取](src/dicom.ts) · [介质与目录](src/media.ts) · [增量追加](src/append.ts) · [多窗阅片](src/center.ts)
- [体积网格](src/volume.ts) · [体绘制](src/volume-light.ts) · [曲面](src/shell.ts) · [配准](src/follow.ts) · [标注进度](src/review.ts)
- 自研部分采用 [MIT 许可](LICENSE)。依赖各自保留许可，详见[第三方说明](THIRD_PARTY_NOTICES.md)。包清单中的 private 字段用于避免误发布到 npm。
- 提交问题时请使用合成数据和最小复现步骤。不要上传病例、截图、导出进度、鉴权信息或院内地址。
