# 第三方组件

本项目独立实现了界面、聊天、记忆与上下文管理逻辑。产品思路参考了 SillyTavern 和 MaiBot 的角色与上下文管理方式。

- Windows 独立程序包含 Node.js 24.14.1，许可证及其第三方声明见 [node-LICENSE.txt](desktop/licenses/node-LICENSE.txt)，也可运行 `此间.exe --licenses` 查看。
- Android 运行适配使用 `buffer`（MIT）及其依赖 `base64-js`（MIT）、`ieee754`（BSD-3-Clause）。对应版权声明由打包器保留在 JavaScript 资源中。
- esbuild、postject、resedit 及 Android SDK/JDK 为构建工具；依赖版本记录在各目录的 package-lock.json 中。

MIT 许可证适用于本项目原创代码，第三方组件保留各自的许可证。

## 角色绘图标签索引

- [角色名索引](catalog/booru-characters.json) 收录角色名与绘图标签的对应关系，数据来自 Aaalice233 的 [ComfyUI-Danbooru-Gallery](https://github.com/Aaalice233/ComfyUI-Danbooru-Gallery)，采用 MIT 许可证。
- [外貌索引](catalog/booru-appearance.json) 从 StoryAura 的 [Danbooru-Dataset-csv](https://huggingface.co/datasets/StoryAura/Danbooru-Dataset-csv) 中筛选角色外貌和服装标签，省略有歧义的单一发色。此数据集采用 MIT 许可证，上游 [Laxhar/noob-wiki](https://huggingface.co/datasets/Laxhar/noob-wiki) 采用 Apache-2.0 许可证。两个索引文件均保留原始出处与许可文本。
