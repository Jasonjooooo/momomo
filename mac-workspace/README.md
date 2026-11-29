# 工作区（Mac 终端命令 `ws`）

让一个 Chrome 窗口停在屏幕右下角，只露出左上角一块，其余在屏幕外。不靠插件，用 macOS 自带的 osascript 摆窗口。

安装：`bash ~/Downloads/ws install`，然后新开终端窗口，`ws new` 或 `ws set`。
常用：`ws park`（停回右下角）、`ws show`（拉出来用）、`ws toggle`、`ws peek 宽 高`、`ws size 宽 高`、`ws status`。
`ws install` 会装一个登录项守着：回关助手把它的右下角小窗口（880×640）摆回屏幕里时，几秒内停回右下角。
