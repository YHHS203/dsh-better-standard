# better-standard

「更好的标准模式」的本体：一个 Agent 预置 + 一个侧栏指令开关面板。
1.输入胶囊了优化：现在图片可直接提交为胶囊形式，更好的让图片插入文本内部
<img width="897" height="234" alt="image" src="https://github.com/user-attachments/assets/d178770f-4b1f-48a2-bee8-8242a665988c" />
2.图片删除优化：现在图片删除会有提示保护，同时可以在文本处“delete”和“点击图片×号”进行删除
<img width="897" height="264" alt="image" src="https://github.com/user-attachments/assets/7a7ec7ac-521c-4178-ab83-cf886cfc3277" />
<img width="892" height="126" alt="image" src="https://github.com/user-attachments/assets/15ddb33d-b6e5-47d0-9cac-cc7af98a69c8" />
3.可自定义的指令面板：指令面板可以自定义选项进行开启和关闭，只显示需要和常用的
<img width="1568" height="875" alt="image" src="https://github.com/user-attachments/assets/2874b15d-7714-419a-a527-ad4abee1f1bd" />
<img width="1920" height="1020" alt="image" src="https://github.com/user-attachments/assets/6d5b049c-484d-4cfa-bf29-6609b52e9284" />

## 安装

1. 打开 DSH 的 **Plugins → Add plugin**。
2. 粘贴仓库地址：

   ```
   github:YHHS203/dsh-better-standard
   ```

   需要固定到某个提交时：

   ```
   github:YHHS203/dsh-better-standard#<40 位 commit SHA>
   ```

3. 安装后确认插件行、图标和详情页正常；再新建（或切换）一个使用「更好的标准模式」的会话验证。

本地开发时也可以直接在 Add plugin 里填这个仓库的绝对路径。

## 组成

- `cordis.patch.yml` 插入两行：Host 插件 `better-standard`，以及预置 `preset-better-standard`。
- `index.js`：只在会话使用 `better-standard` 预置时，通过 `agent.ctx` 注册指令（agent 作用域），并提供 `/api/better-standard/*` 面板接口。
- `client.js`：左侧栏钻石图标（侧栏入口）+ 总面板（左抽屉四格：本地文件 / 本地指令 / 技能 / 模式；抽屉可收起、每页带过滤框）；另外接管输入卡片左侧的原生「+」，改开一块固定尺寸的添加面板（文件 / 指令 / 技能 / 模式；三个清单都带搜索）。文件区支持拖拽 / 点选 / Ctrl+V 粘截图：**图片**挂成 DSH 原生附件（优先 `createDrafts` + `addFiles`，退回原生附件 input；原生缩略图卡片、模型自动看到），同时在正文插一条纯文本胶囊 `〖-文件名-〗`（原生 reference chip、白底胶囊），删胶囊会连带删掉对应附件；**普通文件**按内容去重存到本地目录，正文插 `📃〖-文件名-〗` 胶囊（内部 `ref` 就是 `@path`，删胶囊即删路径），不挂附件，由 AI 需要时自己读。composer 里粘贴/拖入的图片同样截住补胶囊，拖入的普通文件同样插自带路径的 📃 胶囊；文字、链接仍由 DSH 自己处理。另外把消息里的 ```` ```mermaid ```` 围栏渲染成图（流式期间保持源码，可切源码 / 复制，懒加载 `client.mermaid.js`），并给公式块（`math`，以及 `latex` / `tex` 别名）包一层带「查看源码 / 复制」的壳。
- `catalog.js`：指令目录，Host 与 Client 共用。
- `docs/DETAIL.md`：插件详情页正文。

完整用法与边界见 `docs/DETAIL.md`。

## 分发说明

- GitHub 仓库名是 `dsh-better-standard`，npm 包名仍是 `better-standard`；`cordis.patch.yml` 里的插件名必须和包名一致。
- 目前只通过 Git 分发，`package.json` 保留 `private: true` 防止误发 npm。以后要发 npm，再删掉它并把包名改成可用的唯一名字（同时改 `cordis.patch.yml` 的 `name`）。
- `client.mermaid.js` 是 Mermaid 的懒加载分片（约 2.7 MB），不要删。

## 许可证

MIT，见 `LICENSE`。`client.mermaid.js` 内含的第三方组件及声明见 `THIRD_PARTY_NOTICES.md`。
