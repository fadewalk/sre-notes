#!/usr/bin/env python3
"""构建：content/*.md -> HTML -> AES-256-GCM 加密 -> assets/lessons.enc.js

用法: SITE_PASS='<密码>' uv run --with markdown,pygments,cryptography python3 scripts/build.py
仓库只提交加密产物，明文 content/ 不入库。
"""
import base64
import json
import os
import sys
from pathlib import Path

import markdown
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from pygments.formatters import HtmlFormatter

ROOT = Path(__file__).resolve().parent.parent
CONTENT, ASSETS = ROOT / "content", ROOT / "assets"
ITERS = 600_000


def part_of(num: int) -> str:
    if num == 0:
        return "导读"
    if num <= 5:
        return "Part 1 · 硬件与数据中心"
    if num <= 12:
        return "Part 2 · 容器与 Kubernetes 平台"
    return "Part 3 · SRE 功底与专项"


def load_lessons():
    files = sorted(CONTENT.glob("*.md"))
    if not files:
        sys.exit("content/ 下没有章节文件")
    lessons = []
    for f in files:
        num = int(f.stem.split("-", 1)[0])
        text = f.read_text(encoding="utf-8")
        lines = text.lstrip().splitlines()
        title = lines[0].lstrip("# ").strip() if lines and lines[0].lstrip().startswith("#") else f.stem
        html = markdown.markdown(
            text,
            extensions=["fenced_code", "tables", "sane_lists", "codehilite", "toc"],
            extension_configs={
                "codehilite": {"guess_lang": False, "css_class": "codehilite"},
                "toc": {"permalink": False},
            },
        )
        lessons.append({"id": f.stem, "num": num, "part": part_of(num), "title": title, "html": html})
    return lessons


def encrypt(data: bytes, password: str):
    salt, nonce = os.urandom(16), os.urandom(12)
    kdf = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=salt, iterations=ITERS)
    key = kdf.derive(password.encode("utf-8"))
    return salt, nonce, AESGCM(key).encrypt(nonce, data, None)


def main():
    password = os.environ.get("SITE_PASS")
    if not password:
        sys.exit("请通过环境变量 SITE_PASS 提供加密密码")

    lessons = load_lessons()
    payload = {"v": 1, "iters": ITERS, "site": "sre-notes", "lessons": lessons}
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")

    salt, nonce, ct = encrypt(data, password)

    # 往返自检：正确密码必须还原，错误密码必须失败
    kdf = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=salt, iterations=ITERS)
    good = AESGCM(kdf.derive(password.encode("utf-8")))
    assert good.decrypt(nonce, ct, None) == data, "往返解密失败"
    try:
        bad_kdf = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=salt, iterations=ITERS)
        bad = AESGCM(bad_kdf.derive((password + "x").encode("utf-8")))
        bad.decrypt(nonce, ct, None)
        sys.exit("错误密码竟解密成功，加密实现有误")
    except InvalidTag:
        pass

    # Pygments 高亮样式（monokai，配深色代码块背景）
    css = HtmlFormatter(style="monokai").get_style_defs(".codehilite")
    (ASSETS / "pygments.css").write_text(css, encoding="utf-8")

    enc = {
        "v": 1,
        "iters": ITERS,
        "salt": base64.b64encode(salt).decode(),
        "nonce": base64.b64encode(nonce).decode(),
        "ct": base64.b64encode(ct).decode(),
    }
    js = "window.__LESSONS_ENC__ = " + json.dumps(enc) + ";\n"
    (ASSETS / "lessons.enc.js").write_text(js, encoding="utf-8")

    print(f"章节 {len(lessons)} 篇 | 明文 {len(data):,} B -> 密文 {len(ct):,} B")
    for l in lessons:
        print(f"  {l['id']}  {l['title']}")
    print("往返解密自检通过（错误密码已确认被拒）")


if __name__ == "__main__":
    main()
