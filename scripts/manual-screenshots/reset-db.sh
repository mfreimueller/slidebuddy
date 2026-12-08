#!/usr/bin/env bash
# Empties the slidebuddy_manual database and loads the invented sample data (teacher account, decks).
# Restart the backend afterwards (it caches the roster and decks).
set -euo pipefail
cd "$(dirname "$0")/../.."
docker compose exec -T mariadb mariadb -uroot -prootpassword -e \
  "DROP DATABASE IF EXISTS slidebuddy_manual; CREATE DATABASE slidebuddy_manual CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci; GRANT ALL ON slidebuddy_manual.* TO 'slidebuddy'@'%';"
cd backend
export DATABASE_URL=mysql://slidebuddy:slidebuddy@localhost:3306/slidebuddy_manual
npm run --silent teacher:add -- lehrkraft@schule.example "Maria Beispiel"
npm run --silent decks:import -- ../scripts/manual-screenshots/decks | tail -3
