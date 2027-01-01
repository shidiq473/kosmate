# Git Auto-Commit & Push Policy

Setiap kali kamu selesai mengerjakan perubahan kode atau fitur yang diminta user:
1. Pastikan tidak ada error (jalankan build/lint/test jika tersedia).
2. Jika aman, jalankan perintah berikut secara berurutan di terminal:
   - `git add .`
   - `git commit -m "<pesan commit yang jelas dan singkat sesuai perubahan>"`
   - `git push`
3. Jangan pernah melakukan `git push --force`.
4. Jika ada error saat build atau push, berhenti dan laporkan ke user.