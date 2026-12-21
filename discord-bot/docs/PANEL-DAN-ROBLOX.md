# Panel Key System + Koneksi ke Roblox

Dokumen ini menjelaskan apa yang ditambahkan ke folder `discord-bot`, cara memasangnya, dan **cara
menghubungkannya ke Roblox** dari nol.

## 1. Yang ditambahkan (dan yang TIDAK diubah)

`index.js` dan `.env` Anda **tidak disentuh**. Bot lama (`/update`, `/translate`, `/sendpanel`, status berputar)
berjalan persis seperti sebelumnya. Yang baru hanya file tambahan:

| File / folder | Fungsi |
|---|---|
| `start.js` | Pintu masuk baru. Memuat `index.js` apa adanya, lalu memasang panel di sampingnya |
| `panel/` | Semua kode panel (database, key system, tombol, command) |
| `worker.js` | API key system Anda (**tidak diubah**), yang dipanggil script Roblox |
| `roblox/lexshub-key-check.lua` | Kode Luau untuk script Roblox Anda (melewati UI key) |
| `scripts/`, `tests/` | Pengecekan dan test |
| `package.json` | Hanya **menambah** dependensi dan script (`express`, `sequelize`, `sqlite3`, dll.) |

Token yang dipakai adalah `TOKEN`, `CLIENT_ID` dan `GUILD_ID` dari `.env` bot ini. Token bot panel lama
**tidak dipakai lagi** (aplikasinya boleh Anda hapus di Developer Portal).

## 2. Pasang

1. Salin semua isi zip ke folder `discord-bot` (timpa `package.json` saja kalau ditanya).
2. Salin file **`database.sqlite`** dari folder `discord-panel` lama ke folder `discord-bot`,
   supaya key dan whitelist lama ikut terbawa. Kalau tidak ada, database baru dibuat otomatis.
3. Di folder `discord-bot`:
   ```
   npm install
   npm start
   ```
   **Pakai `npm start` (atau `node start.js`), bukan `node index.js`.** Kalau memakai `index.js` langsung,
   panel tidak ikut menyala.
4. Bila di hosting panel (Pterodactyl dsb.): ubah *startup command* menjadi `node start.js`.
5. Di terminal harus muncul baris `[panel] key system panel is ready`.

Jalankan `npm run migrate` bila Anda ingin memperbarui database tanpa menyalakan bot. Bot melakukannya sendiri
saat start.

### Izin bot di Discord
- Bot butuh izin **Manage Roles**, dan role bot harus berada **di atas** role premium
  (Server Settings → Roles). Tanpa ini tombol *Get Role* gagal dengan pesan yang jelas.
- *Server Members Intent* sudah Anda aktifkan untuk bot ini (dipakai `index.js`), cukup.

## 3. Atur lewat Discord (tidak perlu edit file)

Command `/config` (khusus pemilik role owner / Administrator):

| Setting | Isi |
|---|---|
| `script_url` | **Link loader Anda**, yang dipasang setelah `script_key` di tombol *Get Script* |
| `premium_role` | Role yang diberikan setelah redeem / *Get Role* |
| `staff_role` | Role yang boleh memakai command staff |
| `owner_role` | Role yang boleh memakai `/panel` dan `/config` |
| `buy_channel` | Tujuan tombol **Get Key / Buy** |
| `log_channel` | Channel log (redeem, whitelist, reset HWID, dll.) |
| `panel_name` | Judul panel: "`<nama>` Control Panel" |
| `hwid_cooldown_hours` | Jeda antar reset HWID per user (`0` = tanpa batas, bawaan `12`) |

Contoh: `/config set name:script_url value:https://alamat-loader-anda/loader.lua`

`/config show` menampilkan semuanya, `/config reset` mengembalikan ke bawaan.

## 4. Kirim panel

Di channel yang diinginkan jalankan **`/panel send`**. Tampilannya Components V2 seperti foto Anda:
tombol **Get Script · Redeem Key · Get Role · Reset HWID · Info Premium**.

Aturan yang berlaku:

- **Get Script, Get Role, Reset HWID hanya bisa dipakai setelah key di-redeem.** Tanpa key (atau key yang
  baru di-generate tapi belum di-redeem, atau key kedaluwarsa) tombolnya ditolak dengan kartu
  *Access Denied* yang berisi tombol **Redeem Key** dan **Get Key / Buy**.
- **Info Premium** tanpa key menampilkan kartu seperti foto: User, Discord ID, `Unlinked / No Active License`,
  `Premium Role: Not Found`, tombol **Redeem Key** dan **Get Key / Buy**. Dengan key aktif kartunya berisi
  status, key (disamarkan), jumlah device, dan akun Roblox yang memakainya.
- User yang di-blacklist ditolak di semua tombol.

### Alur penjualan
1. Staff: `/genkey amount:5` (opsional `days:30` dan `user:@pembeli` untuk kirim lewat DM).
2. Pembeli: tombol **Redeem Key** → tempel key → key terhubung ke akun Discord-nya dan role premium diberikan.
3. Pembeli: tombol **Get Script** → mendapat:
   ```lua
   script_key="LEXS-XXXXXX-XXXXXX-XXXXXX";
   loadstring(game:HttpGet("https://link-loader-anda"))()
   ```
4. Pembeli menjalankannya di executor. Key aktif saat pertama kali dipakai di Roblox.
5. Ganti device? Tombol **Reset HWID** (mengikuti cooldown).

### Command staff
`/whitelist add|remove|list` · `/blacklist add|remove|list` · `/genkey` · `/removekey` · `/sethwidlimit` ·
`/checkkey` · `/resethwid` (tanpa cooldown) · `/syncvip` · `/listvip` · `/stats`

## 5. Menghubungkan ke Roblox (langkah lengkap)

Ada dua bagian yang bekerja bersama:

```
Discord panel  --(database.sqlite)-->  worker.js (API)  <--HTTP--  script Roblox di executor
```

`worker.js` adalah "server key" Anda. Script Roblox memanggil `POST /redeem` untuk menanyakan apakah key
boleh dipakai di device itu. Panel Discord dan API memakai **database yang sama**.

### Langkah A: pastikan API menyala
`npm start` ikut menyalakan `worker.js` otomatis di port `PORT` (bawaan `3000`). Di log harus ada:
```
[panel] key API (worker.js) started on port 3000
```
Tes lokal:
```
curl http://localhost:3000/
```
Jawabannya `Lexs Hub API Online (MySQL)`. (Tulisan "MySQL" itu hanya teks lama di `worker.js`, bukan masalah.)

- Port bentrok? Isi `PORT=xxxx` di `.env`. Mau menjalankan API terpisah? Isi `RUN_API=false`, lalu jalankan
  `npm run api` dari folder yang sama (database harus file yang sama).
- Selalu jalankan perintah dari **folder `discord-bot`**, karena `worker.js` membuka `database.sqlite` secara relatif.

### Langkah B: buat API bisa diakses dari internet
Roblox/executor tidak bisa memanggil `localhost`. Pilih salah satu:

**1) VPS atau hosting dengan domain (permanen, disarankan).** Arahkan domain (mis. `api.domainanda.com`) ke
server, lalu pasang HTTPS dengan Caddy:
```
api.domainanda.com {
    reverse_proxy localhost:3000
}
```
**2) Cloudflare Tunnel (gratis, HTTPS, tanpa buka port).** Untuk mencoba cepat:
```
cloudflared tunnel --url http://localhost:3000
```
Perintah ini mencetak alamat `https://xxxx.trycloudflare.com`. Alamat itu berubah tiap dijalankan, jadi cocok
untuk tes. Untuk yang tetap, buat *named tunnel* di akun Cloudflare Anda.

**3) Hosting panel (Pterodactyl dsb.).** Minta satu port, isi `PORT` di `.env`, dan alamatnya
`http://IP-SERVER:PORT`. Berfungsi, tetapi HTTPS lebih baik.

### Langkah C: tes API dengan key asli
1. `/genkey amount:1`, lalu redeem lewat panel Discord.
2. Dari terminal:
   ```
   curl -X POST https://ALAMAT-API/redeem -H "Content-Type: application/json" ^
     -d "{\"key\":\"LEXS-...\",\"hwid\":\"TES-1\",\"username\":\"tes\"}"
   ```
   (Di Linux/Mac ganti `^` dengan `\`.) Hasil yang benar pertama kali: `{"status":"premium","message":"Key activated"}`.
3. Ulangi dengan hwid lain: `{"status":"kick","reason":"HWID_LIMIT","limit":1}`. Tekan **Reset HWID** di panel,
   ulangi: `New device registered`.

Jawaban lain: `Key not found` / `Key expired` (`"status":"free"`), atau `500 Server error`
(lihat bagian Masalah umum).

### Langkah D: pasang kode di script Roblox Anda
1. Buka `roblox/lexshub-key-check.lua`.
2. Ganti `API_URL` dengan alamat dari langkah B (tanpa `/` di akhir).
3. Tempel isinya **di bagian paling atas script yang dijalankan loader Anda**, sebelum UI key.
4. Isi dua fungsi di bagian bawah: `RunPremium()` (script premium Anda) dan `ShowMyKeyUI()` (UI key Anda).
   Saat user menekan submit di UI Anda panggil `LexsKey.check(keyYangDiketik)`.
5. Isi `script_url` dengan link loader tersebut: `/config set name:script_url value:https://...`

Hasilnya:
- Pembeli menjalankan teks dari **Get Script** (`script_key="..."` + loader). Kode Luau membaca `script_key`,
  memeriksa ke API, dan kalau valid **UI key dilewati**.
- Key yang valid disimpan di `LexsHub/key.txt` pada executor, jadi lain kali tidak perlu mengetik apa pun.
- Tanpa `script_key` dan tanpa key tersimpan, UI key Anda tampil seperti biasa.

Hasil pengecekan dan artinya:

| `status` dari API | Artinya | Yang dilakukan kode |
|---|---|---|
| `premium` | Key valid, device terdaftar | Menjalankan script premium, menyimpan key |
| `kick` + `HWID_LIMIT` | Batas device tercapai | Pesan: tekan Reset HWID di panel |
| `free` | Key tidak ada / kedaluwarsa | Menghapus key tersimpan, tampilkan UI key |

## 6. Masalah umum

| Gejala | Penyebab / solusi |
|---|---|
| `/redeem` menjawab **500 Server error** | Database lama dari bot panel belum punya kolom `usedBy/gameId/placeId`. Bot menambahkannya otomatis saat start (`[panel] database updated, added: ...`). Jika API dijalankan sendiri, jalankan `npm run migrate` dulu |
| `Cannot find module 'express'` | Belum `npm install` |
| `port 3000 is already in use` | Isi `PORT` lain di `.env` |
| Command panel tidak muncul | Tunggu beberapa detik setelah bot online; bot mendaftarkannya bersama command lama. Cek `GUILD_ID` |
| Tombol panel membalas "owner only" | Anda menjalankan `node index.js`, bukan `npm start` |
| *Get Role* gagal | Beri bot izin Manage Roles dan naikkan role bot di atas role premium |
| Tombol *Get Key / Buy* tidak ada | Isi `buy_channel` lewat `/config` |
| Script Roblox: "no HTTP request function" | Executor tidak mendukung `request`/`http_request`/`syn.request` |

## 7. Catatan penting

- Pengecekan di script Roblox berjalan di sisi client. Siapa pun yang bisa mengubah script yang dijalankannya
  bisa melewati pengecekan itu. `worker.js` hanya menjawab "valid atau tidak" dan tidak mengirim isi script
  premium. Untuk perlindungan nyata, sajikan script premium hanya setelah key terverifikasi di server.
- Pakai HTTPS untuk `API_URL` supaya key dan HWID tidak lewat jaringan tanpa enkripsi.
- Kode Luau tidak bisa diuji di lingkungan pengembangan saya (tidak ada Roblox/executor). Protokol API-nya
  sudah diuji dengan `worker.js` asli, tapi uji kode Luau di executor Anda sendiri.
