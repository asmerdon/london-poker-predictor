# sync

Toothpick's saved settings, encrypted with the site password (AES-256-GCM,
PBKDF2). The app reads and writes `settings.enc.json` here through the GitHub
API; `token.enc.json` is the GitHub token it uses, encrypted the same way.
Not part of the site.
