# Evidence kompetitor dan batas riset

Tanggal observasi 2026-10-23. Sumber: dua putaran crawl ensemble dan pembukaan halaman primer dalam chat. Tidak ada pengujian aplikasi native/dashboard authenticated. UVP/USP adalah interpretasi atas positioning vendor, bukan pembuktian unik.

## Trafik

| Produk | Bukti yang terbaca | Batas |
|---|---|---|
| MAWAQIT | Semrush 5,03M visits Juli 2026; Similarweb global rank 8.097 Mei 2026 | Beda periode/provider, bukan MAU pengurus |
| Masjidbox | Similarweb global rank 74.266 September 2026 | Estimasi, bukan jumlah masjid berbayar |
| DKM.or.id | Similarweb global rank 580.710 September 2026 | Direktori berdekatan, bukan kas langsung |

Sumber: [Semrush MAWAQIT](https://www.semrush.com/website/mawaqit.net/overview/), [Similarweb MAWAQIT](https://www.similarweb.com/website/mawaqit.net/), [Masjidbox](https://www.similarweb.com/website/masjidbox.com/), [DKM](https://www.similarweb.com/website/dkm.or.id/).

Tidak ada ranking trafik lengkap yang terverifikasi untuk TAQMIR, Masjidku, SiROQIB dan MasjidCloud. Halaman statistik Masjidku dinamis tidak mengeluarkan angka pada pengambilan. Tidak mengganti trafik kosong dengan klaim adopsi vendor.

## Play Store — ambang download kumulatif

| Produk | Ambang pada snapshot | Manfaat/fitur |
|---|---|---|
| [MAWAQIT](https://play.google.com/store/apps/details?id=com.kanout.mawaqit) | 5M+ | Jamaah terhubung jadwal masjid, gratis tanpa iklan |
| [MAWAQIT TV](https://play.google.com/store/apps/details?id=com.mawaqit.androidtv) | 500K+ | Jadwal, iqamah, layar ibadah |
| [The Masjid App](https://play.google.com/store/apps/details?id=com.deeds.themasjidapp) | 50K+ | Waktu masjid, pengumuman, kegiatan |
| [Masjidbox One](https://play.google.com/store/apps/details?id=com.masjidbox.one) | 10K+ | Jamaah, waktu, kegiatan, live |
| [CMZ](https://play.google.com/store/apps/details?id=us.msasoftware.connectmazjid) | 5K+ | Direktori, kegiatan, donasi |
| [Maslam DKM](https://play.google.com/store/apps/details?id=com.maslam.maslambackendapp) | 5K+ | Keuangan, jemaah, Iduladha |
| [Masjidbox Screens](https://play.google.com/store/apps/details?id=com.masjidbox.screens) | 5K+ | Layar/playlist jarak jauh |
| [MOSQ](https://play.google.com/store/apps/details?id=foundation.mosq.mosq) | 1K+ | Keuangan, inventaris, zakat, takmir |
| [Smart Masjid](https://play.google.com/store/apps/details?id=id.smartGovernment.smartMasjid) | 1K+ | Keuangan, aset, jamaah, jejaring |
| [Masjidana](https://play.google.com/store/apps/details?id=com.masjid.pro) | 500+ | Keuangan, donasi dan monitoring program |
| [Imarah](https://play.google.com/store/apps/details?id=com.finzaiko.imarah&hl=en_US) | 50+ | Offline multi-dana, export PDF/Excel, backup/restore; beriklan |
| [Rumdah](https://play.google.com/store/apps/details?id=com.rumdah.masjidapp&hl=id) | 50+ | Keuangan, inventaris, export, offline setelah masuk |

Unduhan tidak disamakan dengan trafik, retensi, masjid aktif atau kepuasan pengurus. Tidak menyimpulkan aplikasi kecil lebih buruk.

## Web langsung

| Produk/sumber | Fitur/UVP/USP yang diamati | Implikasi desain |
|---|---|---|
| [TAQMIR](https://taqmir.com/harga) | Suite Indonesia, kas/jurnal/website/jamaah/donasi, paket gratis dan berbayar | Bukan sekadar dashboard; perhatikan paket berbeda dan inkonsistensi tabel manfaat |
| [Masjidku](https://masjidku.app/) | Suite kegiatan/website/keuangan/zakat/kurban/inventaris/TV | Luas fitur bukan validasi kebutuhan MVP |
| [MasjidCloud](https://masjidcloud.com/fitur) | Kas, impor Excel/CSV, audit, role; cloud Supabase | Impor dan perubahan tercatat bernilai; kita tidak mengadopsi cloud role |
| [SiROQIB](https://www.siroqib.id/) | Jurnal, laporan Jumatan dan ZISWAF gratis | Laporan Jumat sudah fitur pasar |
| [Buku Masjid](https://bukumasjid.com/) | Keuangan/transparansi/jadwal khatib/jam masjid | Core loop laporan relevan; testimoni vendor bukan wawancara independen |
| [SIMASJID](https://simasjid.com/) | Keuangan, kurban, informasi jamaah | Kandidat perilaku modul lanjutan |
| [ConnectMazjid](https://connectmazjid.com/) | Sekali update menjangkau app/TV/web, event, donasi | Nilai sinkronisasi tidak bisa direplikasi gratis hanya dengan file lokal |

## Kesimpulan yang dibawa ke spec

Offline dan backup sudah ada, terutama Imarah. Hipotesis pembeda: tanpa akun + laporan Jumat + migrasi CSV + aplikasi portable + recovery teruji. Kebutuhan/adopsi pengurus belum divalidasi. M0 membuktikan feasibility; M4 membuktikan manfaat. Riset bukan izin menyalin code/aset atau klaim lisensi tanpa verifikasi.
