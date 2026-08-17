# build-resources

Tài nguyên cho electron-builder (`buildResources` trong `package.json` → trỏ vào
thư mục này).

- `icon.png` — **ICON TẠM** 1024×1024 sinh bằng `npm run icon:build`
  (`scripts/make-icon.mjs`). electron-builder tự chuyển sang `.icns` (macOS),
  `.ico` (Windows), `.png` (Linux). **Thay bằng thiết kế thật trước khi phát hành.**

Cần thêm trước khi phát hành thật:
- Chứng chỉ ký macOS (Developer ID Application) + notarize.
- Nếu ký Windows: chứng chỉ code-signing.
