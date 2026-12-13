import { MAX_MATERIAL_FILE_BYTES, MAX_MATERIAL_IMAGE_BYTES } from "../file-limits";

export const MAX_CHAT_ATTACHMENTS = 10;
/**
 * Teks panjang (tempel atau ketik) tidak ditolak: seperti ChatGPT/Claude, teks dijadikan lampiran .txt
 * dan dibaca AI sebagai bahan. Pesan chat sendiri tetap pendek sehingga batas server tidak tercapai.
 */
export const LONG_TEXT_CHARS = 4000;
export const LONG_TEXT_NOTE = "Isi pesan saya yang panjang ada di lampiran teks. Tolong baca seluruhnya dan ikuti isinya.";

export function textAttachment(text: string, index = 1): File {
  const name = `Teks tempel ${index} (${text.length.toLocaleString("id-ID")} karakter).txt`;
  return new File([text], name, { type: "text/plain" });
}

/** Pisahkan pesan yang terlalu panjang: lampiran .txt + pesan pendek pengganti. */
export function splitLongMessage(message: string, index = 1): { message: string; file: File | null } {
  if (message.length <= LONG_TEXT_CHARS) return { message, file: null };
  return { message: LONG_TEXT_NOTE, file: textAttachment(message, index) };
}

const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

export function clipboardFiles(clipboard: Pick<DataTransfer, "items">): File[] {
  return Array.from(clipboard.items)
    .filter((item) => item.kind === "file")
    .map((item) => item.getAsFile())
    .filter((file): file is File => file !== null);
}

export function attachmentError(file: File): string | null {
  const image = file.type.startsWith("image/") || /\.(png|jpe?g|webp|gif|svg|bmp|heic)$/i.test(file.name);
  if (image && !IMAGE_TYPES.has(file.type)) return "Gunakan gambar PNG, JPG, WebP, atau GIF.";
  // File besar dikirim berpotongan (chunked-upload.ts), jadi batasnya bukan lagi batas body server.
  const limit = image ? MAX_MATERIAL_IMAGE_BYTES : MAX_MATERIAL_FILE_BYTES;
  if (!file.size) return "Berkas kosong tidak dapat dilampirkan.";
  if (file.size > limit) return `Ukuran ${image ? "gambar" : "berkas"} maksimal ${Math.round(limit / 1048576)} MB.`;
  return null;
}
