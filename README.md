# Chat Highlights · 对话荧光笔

在 Orca 侧栏里为一句话划线，把提问和回答放在一起收藏，或把检索到的摘录导出为 Markdown 和离线彩色 HTML。这里的高亮只出现在插件面板和导出文件里，原生聊天气泡保持原样。

[English & privacy](#english) · 免费开源 · MIT · 独立社区插件

**完整访问权限**　插件包含以你当前账户权限运行的本地 Node.js 程序。它通过 Orca 自带的 CLI 读取你选择的本机聊天。清单仅申请 `storage:own`，该项控制插件私有存储，无法限制本地程序本身的系统权限。请先核对来源和代码，再决定是否批准。

## 安装与使用

需要 macOS 上的 Orca 桌面版 1.4.322 或更高版本、标准安装位置和隔离面板。可在插件目录中按名称查找，也可以用 Orca 的插件安装功能选择包含 `orca-plugin.json` 的已解压文件夹。安装后，在右侧栏点击荧光笔图标。界面跟随 Orca 的中英文设置和深浅主题。

1. 点击「选择本机会话」，按名称查找已打开的工作区聊天。要看 Home Chat，点击「Bot 与 Home Chat」并输入本机 Bot 的名称。也可用右上角的粘贴图标手动摘录。
2. 打开一条会话。点黄色、绿色、蓝色或粉色色点，立即保存整条消息。也能先在同一条消息内拖选，再点颜色。用列表图标按行选择，适合代码和键盘操作。用星标快速收藏，用「收藏问答」保存问题和紧随其后的回答。
3. 点击已有高亮，或点击消息下的摘录计数，修改来源、备注、颜色和星标。再次点选当前颜色可取消着色，摘录仍然保留。点垃圾桶并确认才会删除。
4. 在「摘录」里按关键词、颜色和星标组合筛选。「看原文」可定位当前已加载的消息。若需要重新读取，会先让你选择来源会话。时间取自首次保存成功的那次提交，编辑不会重置。面板显示本地时间，导出使用 UTC。
5. 卡片上的导出按钮只导出该条，搜索栏旁的按钮导出全部筛选结果。编辑框内导出使用当前草稿，清空的备注和来源会省略，已保存的摘录保持原样。选择格式时会重新核对存储和筛选范围。如果内容变更或被删除，请重新确认要导出的摘录。新加入的匹配项不会自动带入。
6. 在系统对话框中确认保存。Markdown 以文字注明颜色，用足够长的代码围栏保留原文。HTML 可离线浏览和打印，使用实际底色，不含脚本和远程资源。

Tab 移动焦点，Enter 或空格激活按钮，Esc 关闭对话框、取消选区或停止读取。划选后焦点移开或保存失败时，可核对选区预览后重试。点「选区 ×」可恢复整条保存。手动摘录失败时，可留在编辑框内再次点「保存」。单条摘录连同备注与定位信息最多 48 KiB，问答最多 12 条消息。空间不足时请先导出，再清理不需要的摘录。

| 会话中的整条与局部高亮 | 摘录中的筛选、星标与问答 |
| --- | --- |
| ![浅色面板，合成观星对话](media/chat.png) | ![深色面板，合成摘录](media/saved.png) |

截图来自实际 HTML 面板的离线浏览器测试，使用合成会话和模拟宿主。首次打开没有示例内容。

## 隐私与读取范围

- 打开面板只加载已保存的摘录。点击列出会话后，插件调用固定路径 `/Applications/Orca.app/Contents/Resources/bin/orca` 的 `agent list` 或指定 Bot 的 `bot chats --bot`。显式指定 `--environment local`。CLI 原始列表可能附带终端代理条目、其他主机名称和选择器、最后问答预览。工作进程丢弃这些信息，只把本机聊天的标题、分组、活动时间和定位所需信息传给面板。Bot 分组采用 CLI 返回且通过检查的名称。插件不调用 `bot list`，不读取终端、关闭的 Bot 会话或远端历史。
- 点击列表中的会话才执行只读的 `agent read`。先看最近 20 条记录，按需扩大到 50、100 条，工具记录也占名额。只取用户和助手的可见文本。工具调用、系统消息、推理、已知注入指令与调度信封、不完整的截断内容会被跳过。CLI 不提供逐条消息 ID 或完整来源标志，含有类似内部标记的正常内容也可能被跳过。可手动粘贴需要的部分。
- 只有主动保存的文字、角色、来源、备注、时间、颜色、星标及版本定位信息进入插件私有存储。定位使用会话与消息摘要、版本和选区偏移，不保存原始会话 ID。列表、未收藏原文和放弃的草稿不写入插件存储。
- **重开与定位**　完整记录会核对会话、列表活动时间、可见内容和位置。若只读到末尾一部分或有截断，重复的回答可能无法区分，此时标记只在本次读取中定位。可以先加载更早记录，再划选保存。切换读取范围、会话变化或来源失效时，无法核实的标记不会重贴，原摘录仍可搜索和导出。列表过期后请刷新重选。
- 插件不扫描会话文件，不后台枚举，不向聊天发消息，不注入宿主，不联网、不做统计、不记录正文。私有存储是本机普通数据，未另行加密。卸载前请先导出重要内容。导出会包含保存的来源和备注，插件不会获知保存路径。分享文件前请自行检查敏感信息。

## English

Chat Highlights is a free, independent sidebar plugin for Orca Desktop on macOS 1.4.322 or later. Use the standard app location and isolated panels. Install from the plugin directory or select an extracted plugin folder. Open the highlighter icon in the right sidebar. The interface follows Orca’s English or Chinese locale and light or dark theme.

Choose a local workspace chat, enter a local bot name for Home Chat, or paste text manually. Pick a color to save a whole message, drag to select an exact passage, or use the line picker with the keyboard. Star a message or save a question with its answers. Select a mark to change its color or edit the source and note. Choose the same color again to remove its tint. Deletion requires confirmation.

If focus moves or a save fails, check the selection preview before retrying. Press Esc or **Part ×** to clear it. Retry a pasted draft directly in the editor. Search saved text, notes and sources. Combine a color filter with starred items. Use **In chat** to find the original when available. The first successful save sets the timestamp, shown locally in the panel and in UTC in exports. Edits keep that time.

Export one item or all matching results, then confirm the native save dialog. Exporting inside the editor uses the current draft, including cleared fields, without overwriting the saved item. The plugin rechecks storage, selected versions and filters before export. Changes or deletions can require a new selection. Later matches are excluded. Markdown includes color labels and literal text. The offline HTML uses colored marks and contains no scripts or external resources. Each excerpt is limited to 48 KiB including metadata, with up to 12 messages per Q&A.

### Access and privacy

**Full user access.** A trusted Node.js worker runs with your account’s system access. Its only requested host capability, `storage:own`, grants private plugin storage. The worker itself is unsandboxed. Review the publisher and source before approval.

- No chat enumeration on launch. On demand the worker calls the bundled Orca CLI with fixed local arguments. Raw lists may include terminal agents, names and selectors of other hosts, and question or answer previews. The worker discards those details, uses the validated bot name returned by the CLI and reads only a selected, listed local chat. No terminal transcripts, remote history, filesystem scans, background collection, chat writes, host modifications, telemetry or network requests by this plugin.
- The CLI returns recent entries in windows of 20, 50 and 100, including tools. The plugin filters for user and assistant text and skips shortened entries, tools, hidden roles and recognized internal envelopes. Text resembling control messages may be omitted. CLI entries have no stable message ID. Complete reads are checked against the session, activity time, position and visible content. With partial or shortened history, marks apply only to that read. Load earlier entries before saving where possible. Saved excerpts remain available even when the source can no longer be verified.
- Only explicitly saved excerpts and their roles, sources, notes, saved times, colors, stars and hashed anchors are persisted. Unsaved text stays in memory. Private storage has no extra encryption. Exports include sources and notes and are written only after you choose a format and save location. The plugin never receives the destination path. Export before uninstalling. Highlights are confined to the panel and exported documents.

## Development

No build step or runtime package dependencies. The manifest uses the repository owner for publisher attribution. The CLI reads follow Orca’s [agent conversation contract](https://github.com/stablyai/orca/blob/v1.4.322/src/shared/agent-conversations/agent-conversation-contracts.ts) and [bot chat rows](https://github.com/stablyai/orca/blob/v1.4.322/src/shared/bots/bot-chat-row.ts).

```sh
/Applications/Orca.app/Contents/Resources/bin/orca plugin types . --json
/Applications/Orca.app/Contents/Resources/bin/orca plugin validate . --json
/Applications/Orca.app/Contents/Resources/bin/orca plugin test . --json
/Applications/Orca.app/Contents/Resources/bin/orca plugin check . --json
/Applications/Orca.app/Contents/Resources/bin/orca plugin inspect . --json
```

For development only, type-check with TypeScript and Node typings using `tsc -p .`. With Node 24+, Chrome, TypeScript and `playwright-core` available, run `node tests/panel.e2e.mjs`. The browser test uses synthetic fixtures and stand-ins for the CLI, storage and native save dialog. It exercises the actual HTML panel and worker service at 320 and 640 CSS pixels. Screenshots go to `.orca/shots`. Synthetic save payloads are written to `.orca/exports` and read back for verification. Orca’s `plugin check` validates the manifest but does not render HTML panels.
