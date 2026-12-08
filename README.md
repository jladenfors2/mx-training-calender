# MX Training Calender

Säsongsplanering för enduro: tävlingskalender, träningspass och uppföljning av träningstimmar för 2027.

## Vad finns

- **Översikt & tid:** planerade och genomförda träningstimmar per månad, jämfört med ett veckomål.
- **Kalender:** din träningskalender, hela året vecka för vecka, med helger och röda dagar markerade. Den visar tävlingar du deltar i och alla dina träningspass. Klicka på en dag för att lägga till tävling eller pass.
- **Tävlingar:** alla tävlingar och event, även de du inte ska köra. Bocka i *Deltar* för att ta med en tävling i träningskalendern (status Planerad, Anmäld eller Genomförd räknas som deltar; Idé och Struken gör det inte).
- **Tävlingar:** SM-deltävlingar, lokala tävlingar, klassikerlopp, andra tävlingar och läger, med status (Idé, Planerad, Anmäld, Genomförd, Struken). Varnar när två tävlingar hamnar samma vecka.
- **Träningspass:** återkommande pass (t.ex. tisdag och torsdag kväll plus lördag) som kan hoppa över tävlingsdagar. Bocka av pass för pass eller en hel vecka.

Sidan är skyddad med användarnamn och lösenord, utom kalendern: den finns publikt och skrivskyddad på `/kalender`, och den som inte är inloggad hamnar där. Den publika kalendern är en tävlingskalender: den visar alla tävlingar och event (namn, typ, datum och plats) så att andra ser vad som finns. Den visar inte om du deltar, och inga träningspass, anteckningar, körtider eller inställningar. Allt som ändrar planen kräver inloggning.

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

Tester (bland annat att skrivningar kräver inloggning och att den publika kalendern inte läcker privata fält):

```bash
npm test
```

## Railway

Bygger med `Dockerfile` enligt `railway.json`. Sätt `ADMIN_USER`, `ADMIN_PASSWORD` och `SESSION_SECRET` som hemliga miljövariabler. Lägg till en volym, t.ex. monterad på `/data`, annars försvinner planen vid varje ny deploy. Servern använder volymen automatiskt (via `RAILWAY_VOLUME_MOUNT_PATH`), och `DATA_DIR` behöver bara sättas om du vill peka någon annanstans. Saknas volym visar sidan en röd varning och loggen säger det vid start.
