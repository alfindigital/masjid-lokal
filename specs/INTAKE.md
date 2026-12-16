# Intake — Masjid Lokal

Tanggal 2026-10-23. Intake dari percakapan yang sudah berlangsung; tidak mengulang pertanyaan yang sudah dijawab.

| Topik | Jawaban eksplisit | Implikasi |
|---|---|---|
| purpose | Membantu manajemen masjid lewat app gratis | Nilai operasional, bukan monetisasi wajib |
| ops | Opex nihil/minimum | Tidak menggunakan backend, OTP, AI, API berbayar |
| data | Lokal, ekspor/impor | File mandiri dan uji restore adalah fitur inti |
| auth | Tanpa login | Perangkat/file menjadi batas akses |
| resilience | Masih bisa dipakai ketika layanan down | Distribusi aplikasi offline, bukan backup data saja |
| research | Kompetitor web/Play Store, trafik, UVP/USP | Evidence tersimpan dengan batasan metrik |
| validation | Belum punya akses pengurus | Kebutuhan pasar masih hipotesis |
| deliverable | Detail plan + spec-kit dalam folder lokal | Dokumentasi saja |

## Pertanyaan review yang belum terjawab

1. **scope:** rilis kas dan recovery lebih dulu (default), atau jadwal/inventaris wajib sejak awal? Opsi kedua menambah acceptance dan waktu.
2. **roles:** satu bendahara pemegang file utama (default), atau penginput bersama? Opsi kedua memerlukan desain konflik/sinkronisasi baru.
3. **data:** backup plaintext dengan disclosure (default), atau enkripsi wajib sejak rilis pertama? Enkripsi menambah risiko lupa password dan beban pengujian.
4. **platform:** Android PWA + Windows portable (default), atau portable iPhone juga wajib? Opsi kedua butuh pembuktian distribusi/perilaku file pada iOS.
5. **business:** gratis tanpa iklan (default), atau ada sponsor sukarela? Sponsor tidak boleh mengirim data buku.
6. **distribution:** cukup folder lokal saat ini (sudah diminta), selanjutnya source publik atau distribusi tertutup? Belum menetapkan lisensi atas nama owner.

Semua default dicatat sebagai OD dalam CONTEXT, tidak diisi sebagai jawaban user. Atas instruksi langsung owner untuk menulis spec dan plan sekarang, paket berikut merupakan proposal reviewable, bukan hasil interview/persetujuan yang direkayasa.
