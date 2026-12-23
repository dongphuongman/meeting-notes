/**
 * Chuẩn hoá để so khớp: bỏ dấu, đ/Đ → d, chữ thường.
 * NFD tách dấu thành combining mark (U+0300–U+036F) để xoá; cũng làm NFC/NFD
 * của cùng một chuỗi về cùng kết quả (FR-46). 'đ' là chữ cái riêng, NFD không
 * tách được nên phải thay thủ công. Lower trước để 'Đ' → 'đ' → 'd'.
 */
export function normalizeForSearch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/đ/g, 'd');
}

/**
 * Lọc theo tiêu đề (FR-15). Tiêu đề thiếu (meeting.json cũ/lỗi) coi như chuỗi rỗng. Dùng includes thay vì RegExp để ký tự đặc biệt
 * như ( . * không cần escape và không thể gây lỗi. filter trả mảng mới,
 * giữ thứ tự và không đụng đầu vào.
 */
export function filterByTitle<T extends { title: string }>(items: readonly T[], query: string): T[] {
  const q = normalizeForSearch(query).trim();
  if (q === '') return [...items];
  return items.filter((it) => normalizeForSearch(it.title ?? '').includes(q));
}
