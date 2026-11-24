import { getLicenseNow } from './licenseStore';
// Hỏi lại trước khi gửi số lượng lớn, kèm thời gian dự kiến
export const BIG_SEND_THRESHOLD = 50;

export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  if (s < 90) return `${s} giây`;
  const m = Math.round(s / 60);
  if (m < 90) return `${m} phút`;
  const h = Math.floor(m / 60);
  return `${h} giờ ${m % 60} phút`;
}

/** Trả về true nếu được phép chạy (số lượng nhỏ, hoặc người dùng đồng ý) */
export function confirmBigSend(count: number, delaySeconds: number, what: string, accountCount: number): boolean {
  // Bản quyền hết hạn / chưa kích hoạt: không cho chạy chiến dịch
  const lic = getLicenseNow();
  if (lic && !lic.canSend) {
    alert(lic.status === 'expired_grace'
      ? 'Bản quyền đã hết hạn nên chức năng gửi tin, kết bạn và quét nhóm đã khoá. Hãy gia hạn để dùng tiếp.'
      : 'Bản quyền chưa kích hoạt hoặc không còn hiệu lực.');
    return false;
  }
  if (count < BIG_SEND_THRESHOLD) return true;
  const eta = formatDuration(count * Math.max(1, delaySeconds));
  return confirm(
    `Sắp ${what} cho ${count} người bằng ${accountCount} tài khoản.\n` +
    `Giãn cách ${delaySeconds} giây/lượt → dự kiến mất khoảng ${eta}.\n\n` +
    `Gửi nhiều cho người lạ trong thời gian ngắn có thể khiến Zalo hạn chế tài khoản. Tiếp tục?`
  );
}
