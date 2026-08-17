// AudioWorkletProcessor: Float32 (mono) → PCM Int16 s16le, phát theo khối 1600
// sample (= 100 ms ở 16 kHz). Chạy trong luồng audio riêng, không chặn UI.
//
// Vì sao gửi PCM thô chứ không phải WebM: chunk WebM thứ 2 trở đi không có header
// container nên Soniox không decode được — lỗi chí mạng của v1. PCM mỗi khối tự
// đứng độc lập.
//
// Logic đổi mẫu ở đây là nguồn chân lý; test nạp chính file này để kiểm, không
// sao chép sang nơi khác (tránh lệch).

const FRAME = 1600; // sample mỗi khối

class PCMWorklet extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buf = new Int16Array(FRAME);
    this._n = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true; // chưa có nguồn — giữ worklet sống
    const ch = input[0];
    if (!ch) return true;

    for (let i = 0; i < ch.length; i++) {
      // Kẹp về [-1, 1] rồi scale sang s16le. Âm dùng 0x8000 để chạm đúng -32768.
      let s = ch[i];
      if (s > 1) s = 1;
      else if (s < -1) s = -1;
      this._buf[this._n++] = s < 0 ? s * 0x8000 : s * 0x7fff;

      if (this._n === FRAME) {
        // slice() tạo buffer mới để transfer; sau đó dựng buffer mới cho khối kế.
        const out = this._buf.slice(0, FRAME);
        this.port.postMessage(out.buffer, [out.buffer]);
        this._buf = new Int16Array(FRAME);
        this._n = 0;
      }
    }
    return true;
  }
}

registerProcessor('pcm-worklet', PCMWorklet);
