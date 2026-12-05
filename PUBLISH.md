# 发布到 GitHub

目标：让别人在 DSH 里用 `github:YHHS203/dsh-better-standard` 直接安装。

这份目录是干净的发布副本；开发目录 `user_platform/dev/better-standard` 不要直接推。

## 1. 在 GitHub 建仓库

1. 打开 <https://github.com/new>。
2. **Repository name** 填 `dsh-better-standard`。
3. 选 **Public**。
4. 不要勾 “Add a README file”“Add .gitignore”“Choose a license”——这个目录里已经准备好了。
5. 点 **Create repository**。

## 2. 推上去

```powershell
cd D:\DSH-database\publish\dsh-better-standard
git init -b main
git add .
git commit -m "feat: better-standard DSH plugin"
git remote add origin https://github.com/YHHS203/dsh-better-standard.git
git push -u origin main
```

第一次 push 会弹浏览器登录 GitHub，按提示授权即可。

如果提示没有权限，去 GitHub → Settings → Developer settings → Personal access tokens
建一个带 `repo` 权限的 token，push 时用户名填 `YHHS203`，密码填 token。

## 3. 打版本标签（建议）

```powershell
git tag v0.1.0
git push origin v0.1.0
```

## 4. 验证安装

DSH → **Plugins → Add plugin**，粘贴：

```
github:YHHS203/dsh-better-standard
```

安装后确认：插件行有标题/描述、图标正常、详情页显示 `docs/DETAIL.md`；再发一条
```` ```mermaid ```` 消息确认图能渲染。

要固定到某个提交：

```
github:YHHS203/dsh-better-standard#<40 位 commit SHA>
```

## 之后更新

```powershell
git add .
git commit -m "fix: ..."
git push
```

安装方重新安装/升级即可。替换已安装的包通常需要重启 DSH 才会加载新代码。

## 关于 npm

现在 `package.json` 里是 `"private": true`，npm 发不出去，这是故意的。
以后要发 npm：删掉 `private`，把 `name` 改成唯一的包名（例如 `@yhhs203/dsh-better-standard`），
同时把 `cordis.patch.yml` 里的 `name: better-standard` 改成同一个包名，再
`npm publish --access public`。
