# sre-notes

个人学习笔记站点（GitHub Pages）。内容在本地撰写并以密码加密后构建，仓库内不含明文内容。

## 构建

    SITE_PASS='<访问密码>' uv run --with markdown,pygments,cryptography python3 scripts/build.py

- 明文章节位于本地 `content/`（已被 `.gitignore` 排除，不入库）。
- 构建产出 `assets/lessons.enc.js`（AES-256-GCM + PBKDF2），由 `index.html` 在浏览器端解密。
- `robots.txt` 为 `Disallow: /`，仅表达不被搜索引擎收录的意愿。

## 本地预览

    python3 -m http.server 8788

浏览器打开 <http://127.0.0.1:8788>。
