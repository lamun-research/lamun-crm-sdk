export type Locale = 'id' | 'en';

const id = {
  open: 'Buka chat',
  close: 'Tutup chat',
  back: 'Kembali ke daftar percakapan',
  title: 'Hubungi kami',
  greeting: 'Halo! Ada yang bisa kami bantu?',
  start: 'Kirim pesan baru',
  resume: 'Lanjutkan percakapan',
  list: 'Percakapanmu',
  empty: 'Belum ada percakapan.',
  placeholder: 'Tulis pesan…',
  input: 'Pesan',
  send: 'Kirim',
  sending: 'Mengirim…',
  failed: 'Gagal terkirim.',
  retry: 'Coba lagi',
  you: 'Kamu',
  closed: 'Selesai',
  unread: 'pesan belum dibaca',
  newFrom: 'Pesan baru dari',
  emailInvalid: 'Alamat email tidak valid.',
  error: 'Tidak dapat terhubung. Coba lagi sebentar lagi.',
  loading: 'Memuat…',
  online: 'Biasanya membalas dalam beberapa menit',
  offline: 'Sedang offline',
  away: 'Kami sedang offline. Tinggalkan pesan, kami akan membalas secepatnya.',
  choices: 'Pilihan balasan',
  preIntro: 'Sebelum mulai, isi data berikut supaya kami bisa menghubungimu.',
  preName: 'Nama',
  preEmail: 'Email',
  prePhone: 'Nomor HP',
  optional: 'opsional',
  preStart: 'Mulai chat',
  preRequired: 'Lengkapi kolom yang wajib diisi.',
  phoneInvalid: 'Nomor HP tidak valid.',
};

export type Strings = typeof id;

const en: Strings = {
  open: 'Open chat',
  close: 'Close chat',
  back: 'Back to conversations',
  title: 'Contact us',
  greeting: 'Hi! How can we help?',
  start: 'Send us a message',
  resume: 'Continue the conversation',
  list: 'Your conversations',
  empty: 'No conversations yet.',
  placeholder: 'Write a message…',
  input: 'Message',
  send: 'Send',
  sending: 'Sending…',
  failed: 'Not delivered.',
  retry: 'Retry',
  you: 'You',
  closed: 'Resolved',
  unread: 'unread messages',
  newFrom: 'New message from',
  emailInvalid: 'That email address is not valid.',
  error: 'Cannot connect. Please try again shortly.',
  loading: 'Loading…',
  online: 'Usually replies in a few minutes',
  offline: 'Offline',
  away: "We're offline right now. Leave a message and we'll reply as soon as we can.",
  choices: 'Reply options',
  preIntro: 'Before we start, tell us how to reach you.',
  preName: 'Name',
  preEmail: 'Email',
  prePhone: 'Phone number',
  optional: 'optional',
  preStart: 'Start chat',
  preRequired: 'Please fill in the required fields.',
  phoneInvalid: 'That phone number is not valid.',
};

export const strings = (l?: Locale): Strings => (l === 'en' ? en : id);

/** Contact card copy, in the visitor's page language (en / id / pt), else the widget language. */
export interface CardStrings {
  intro: string;
  name: string;
  email: string;
  copy: string;
  send: string;
  skip: string;
  invalid: string;
  needEmail: string;
  thanks: string;
  /** `{email}` is replaced by the address. */
  thanksCopy: string;
  error: string;
}

const cards: Record<'en' | 'id' | 'pt', CardStrings> = {
  en: {
    intro: 'Leave your name and email so we can follow up. Both are optional.',
    name: 'Name',
    email: 'Email',
    copy: 'Send me a copy of this conversation by email',
    send: 'Send',
    skip: 'Skip',
    invalid: 'That email address is not valid.',
    needEmail: 'Add your email to get a copy, or untick the box.',
    thanks: 'Thanks, got it.',
    thanksCopy: 'Thanks! We will email a copy to {email} when this conversation is resolved.',
    error: 'Cannot connect. Please try again shortly.',
  },
  id: {
    intro: 'Tinggalkan nama dan email supaya kami bisa menghubungimu. Keduanya opsional.',
    name: 'Nama',
    email: 'Email',
    copy: 'Kirim salinan percakapan ini ke email saya',
    send: 'Kirim',
    skip: 'Lewati',
    invalid: 'Alamat email tidak valid.',
    needEmail: 'Isi email untuk menerima salinan, atau hapus centangnya.',
    thanks: 'Terima kasih, sudah kami simpan.',
    thanksCopy: 'Terima kasih! Salinan percakapan akan kami kirim ke {email} saat percakapan selesai.',
    error: 'Tidak dapat terhubung. Coba lagi sebentar lagi.',
  },
  pt: {
    intro: 'Deixe seu nome e e-mail para podermos dar retorno. Ambos são opcionais.',
    name: 'Nome',
    email: 'E-mail',
    copy: 'Enviar uma cópia desta conversa para o meu e-mail',
    send: 'Enviar',
    skip: 'Pular',
    invalid: 'Este endereço de e-mail não é válido.',
    needEmail: 'Informe seu e-mail para receber a cópia, ou desmarque a opção.',
    thanks: 'Obrigado, recebemos seus dados.',
    thanksCopy: 'Obrigado! Enviaremos uma cópia para {email} quando esta conversa for resolvida.',
    error: 'Não foi possível conectar. Tente novamente em instantes.',
  },
};

/** Card copy for a BCP 47 tag (`pt-BR` → pt); other languages use the widget locale. */
export function cardStrings(tag: string | undefined, fallback?: Locale): CardStrings {
  const lang = String(tag || '').toLowerCase().split(/[-_]/)[0];
  if (lang === 'en' || lang === 'id' || lang === 'pt') return cards[lang];
  return fallback === 'en' ? cards.en : cards.id;
}

/** Attachment copy (en / id / pt), picked like the contact card. `{max}` / `{n}` are replaced. */
export interface AttStrings {
  attach: string;
  drop: string;
  uploading: string;
  tooLarge: string;
  type: string;
  tooMany: string;
  rate: string;
  quota: string;
  failed: string;
  unavailable: string;
  retry: string;
  remove: string;
  open: string;
  download: string;
  close: string;
}

const atts: Record<'en' | 'id' | 'pt', AttStrings> = {
  en: {
    attach: 'Attach a file',
    drop: 'Drop files here to attach them',
    uploading: 'Uploading…',
    tooLarge: 'File is too large (max {max}).',
    type: 'This file type is not supported.',
    tooMany: 'You can attach up to {n} files per message.',
    rate: 'Too many uploads. Please wait a moment.',
    quota: 'Upload limit for today reached.',
    failed: 'Upload failed.',
    unavailable: 'Attachments are not available right now.',
    retry: 'Retry',
    remove: 'Remove',
    open: 'Open image',
    download: 'Download',
    close: 'Close',
  },
  id: {
    attach: 'Lampirkan file',
    drop: 'Lepaskan file di sini untuk melampirkan',
    uploading: 'Mengunggah…',
    tooLarge: 'File terlalu besar (maks. {max}).',
    type: 'Jenis file ini tidak didukung.',
    tooMany: 'Maksimal {n} file per pesan.',
    rate: 'Terlalu banyak unggahan. Tunggu sebentar.',
    quota: 'Batas unggahan hari ini sudah tercapai.',
    failed: 'Gagal mengunggah.',
    unavailable: 'Lampiran sedang tidak tersedia.',
    retry: 'Coba lagi',
    remove: 'Hapus',
    open: 'Buka gambar',
    download: 'Unduh',
    close: 'Tutup',
  },
  pt: {
    attach: 'Anexar arquivo',
    drop: 'Solte os arquivos aqui para anexar',
    uploading: 'Enviando…',
    tooLarge: 'O arquivo é grande demais (máx. {max}).',
    type: 'Este tipo de arquivo não é aceito.',
    tooMany: 'Você pode anexar até {n} arquivos por mensagem.',
    rate: 'Muitos envios. Aguarde um momento.',
    quota: 'Limite de envios de hoje atingido.',
    failed: 'Falha no envio.',
    unavailable: 'Anexos indisponíveis no momento.',
    retry: 'Tentar de novo',
    remove: 'Remover',
    open: 'Abrir imagem',
    download: 'Baixar',
    close: 'Fechar',
  },
};

/** Attachment copy for a BCP 47 tag (`pt-BR` → pt); other languages use the widget locale. */
export function attStrings(tag: string | undefined, fallback?: Locale): AttStrings {
  const lang = String(tag || '').toLowerCase().split(/[-_]/)[0];
  if (lang === 'en' || lang === 'id' || lang === 'pt') return atts[lang];
  return fallback === 'en' ? atts.en : atts.id;
}
