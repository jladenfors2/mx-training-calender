# MX Training Calender

Säsongsplanering för enduro: tävlingskalender, träningspass och uppföljning av träningstimmar för 2027.

## Vad finns

- **Översikt & tid:** planerade och genomförda träningstimmar per månad, jämfört med ett veckomål.
- **Kalender:** hela året vecka för vecka, med helger och röda dagar markerade. Klicka på en dag för att lägga till tävling eller pass.
- **Tävlingar:** SM-deltävlingar, lokala tävlingar, klassikerlopp, andra tävlingar och läger, med status (Idé, Planerad, Anmäld, Genomförd, Struken). Varnar när två tävlingar hamnar samma vecka.
- **Träningspass:** återkommande pass (t.ex. tisdag och torsdag kväll plus lördag) som kan hoppa över tävlingsdagar. Bocka av pass för pass eller en hel vecka.

Sidan är skyddad med användarnamn och lösenord, utom kalendern: den finns publikt och skrivskyddad på `/kalender`, och den som inte är inloggad hamnar där. Den publika kalendern visar tävlingar och träningspass men inte anteckningar, körtider eller tävlingar med status Idé eller Struken.

## Lagring

Planen sparas på servern i `DATA_DIR/plan.json` (standard `data/`), och en kopia per dag läggs i `DATA_DIR/backups/`. Webbläsaren har en lokal kopia så att sidan visas direkt, och ändringar syns på alla enheter där man är inloggad. Ändras planen från två enheter samtidigt vinner den som sparade först, och den andra får ladda om.

Under Inställningar finns export och import av JSON, t.ex. för att flytta in data från en tidigare version.

## Köra lokalt

Kopiera `.env.example` till `.env` och fyll i `ADMIN_USER`, `ADMIN_PASSWORD` och `SESSION_SECRET`. Lösenordet ska inte ligga i git.

```bash
npm install
npm start
```

Öppna [http://localhost:3000](http://localhost:3000).

## Railway

Bygger med `Dockerfile` enligt `railway.json`. Sätt `ADMIN_USER`, `ADMIN_PASSWORD` och `SESSION_SECRET` som hemliga miljövariabler. Lägg till en volym, t.ex. monterad på `/data`, annars försvinner planen vid varje ny deploy. Servern använder volymen automatiskt (via `RAILWAY_VOLUME_MOUNT_PATH`), och `DATA_DIR` behöver bara sättas om du vill peka någon annanstans. Saknas volym visar sidan en röd varning och loggen säger det vid start.

Vid start loggar servern vilken `DATA_DIR` och volym den använder och vilken plan som laddades (version, antal tävlingar och pass), så det syns direkt i Railway-loggen att planen finns kvar efter en deploy. Planen skrivs till en temporär fil som sedan döps om, så `plan.json` blir aldrig halvskriven. Skulle den ändå gå sönder används senaste dagskopian i `backups/`.

## Tester

```bash
npm test
```

Testerna kontrollerar att planen sparas och läses rätt, och startar om servern mot samma mapp för att se att alla ändringar finns kvar.
