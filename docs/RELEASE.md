# Phát hành — checklist (Phase 7)

Tự động hoá đã lo phần logic; phần dưới là những việc **buộc chạy tay** vì cần
thiết bị âm thanh, hộp thoại quyền OS, key thật, hoặc thời gian dài.

## Cổng tự động (chạy trước mọi thứ)

```bash
npm run typecheck        # tsc + vue-tsc
npm run lint
npm test                 # 217 unit + tích hợp
npm run test:e2e         # 9 E2E qua app Electron thật
npm run test:regression  # bộ 4.2: luồng mất dữ liệu + bug v1
npm run build            # typecheck → build:app → electron-builder (3 OS)
```

Đỏ ở bất kỳ đâu → **trả build**, không test tiếp.

## Smoke test 15 phút mỗi build (mục 4.1)

- [ ] App khởi động, **không lỗi JS ở console**
- [ ] Nhập Soniox API key ở Cài đặt, báo đã lưu
- [ ] Ghi 30 giây → thấy text tạm (xám) rồi text chốt
- [ ] Dừng → cuộc họp ở Lịch sử với **đúng số segment**
- [ ] Mở lại cuộc họp → transcript đầy đủ
- [ ] Nhập key LLM → sinh được tóm tắt

Smoke fail thì trả build ngay.

## Checklist theo nền tảng (mục 3.3) — Win / macOS / Linux

| Hạng mục | Win | macOS | Linux |
|---|---|---|---|
| Xin quyền mic lần đầu, hộp thoại đúng | ☐ | ☐ | ☐ |
| Từ chối quyền → thông báo đúng, không crash | ☐ | ☐ | ☐ |
| Thu âm hệ thống | ☐ loopback | ☐ báo cần BlackHole | ☐ nguồn .monitor |
| Rút micro USB giữa lúc ghi | ☐ | ☐ | ☐ |
| Máy ngủ rồi thức giữa lúc ghi | ☐ | ☐ | ☐ |
| Key lưu đúng kho khoá OS | ☐ DPAPI | ☐ Keychain | ☐ libsecret |
| Gói cài chạy trên máy sạch | ☐ nsis | ☐ dmg | ☐ AppImage |

## Kiểm thật (không dựng bằng fake được)

- [ ] **Soniox thật, 10 phút**: transcript có nhãn người nói đúng (chốt Phase 2).
- [ ] **LLM thật, cuộc họp ~2 tiếng**: đối chiếu ước lượng chi phí vs thực tế (QĐ-03).
- [ ] **NFR-01**: độ trễ nói → text tạm ≤ 1,5 giây.
- [ ] **NFR-03**: ghi liên tục 3 giờ, RAM ≤ 500 MB, không tăng tuyến tính.

## Thăm dò (mục 3.4, phiên 90 phút, sau khi bộ tự động xanh)

1. Ngắt mạng ở nhiều thời điểm — tìm chỗ mất dữ liệu / trạng thái treo.
2. Thao tác nhanh chồng chéo — bấm nút hai lần, chuyển trang lúc ghi, đổi ngôn ngữ liên tục.
3. Dữ liệu biên — cuộc họp 3 tiếng, 5 giây, im lặng hoàn toàn, tên người nói 200 ký tự.

## Tiêu chí RA (mục 4.1) — không thương lượng

- [ ] 100% test case ưu tiên **Cao** đã chạy.
- [ ] Không còn bug **Nghiêm trọng/Cao** ở trạng thái mở.
- [ ] **NFR-04** (key không lộ), **NFR-05** (crash mất ≤ 1 segment), **NFR-06** (CSP) đạt tuyệt đối.
- [ ] Checklist tay hoàn tất trên cả ba OS.
- [ ] Bug hoãn được ghi nhận + chấp thuận bằng văn bản.

## Ghi chú ký & đóng gói

- macOS: cần **Developer ID Application** hợp lệ để ký + notarize (bản `--dir`
  thử nghiệm bỏ qua ký). Chưa ký thì macOS chặn mở trên máy khác.
- Icon ứng dụng chưa đặt (`build-resources/` trống) — thêm trước khi phát hành thật.
- `release/` bị gitignore; artefact không commit.
