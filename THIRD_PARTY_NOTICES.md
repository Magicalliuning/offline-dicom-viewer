# Third-party notices

The [MIT license](LICENSE) in this repository applies to the project's own code. Third-party components retain their own notices. The standalone HTML includes the project license and the following dependency notices under 使用说明 → 组件与许可.

| Component | Purpose | Notice |
| --- | --- | --- |
| [dicom-parser 1.8.21](https://www.npmjs.com/package/dicom-parser/v/1.8.21) | DICOM elements and file metadata | MIT, Chris Hafey. Included from the installed package at build time. |
| [fflate 0.8.2](https://www.npmjs.com/package/fflate/v/0.8.2) | ZIP support | MIT, Arjun Barrett. Included from the installed package at build time. |
| [dcmjs-codecs 0.0.8](https://www.npmjs.com/package/dcmjs-codecs/v/0.0.8) | WebAssembly image decoder | [MIT, Pantelis Georgiadis](vendor/dicom15/dcmjs-codecs.txt) and [bundled codec notices](vendor/dicom15) |

This software is based in part on the work of the Independent JPEG Group.

The build verifies the WebAssembly binary against a pinned SHA-256 digest. Its embedded notices cover Better Enums, Brotli, CharLS, Highway, IJG, JPEG XL, OpenJPEG, OpenJPH and skcms. The app does not load an external decoder at runtime.

Build and test dependencies are specified in [package-lock.json](package-lock.json). Chrome is supplied by the operator. No third-party scans, inference weights or reference segmentations are distributed with this release.
