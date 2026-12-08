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

Tjänsten bygger med `Dockerfile` enligt `railway.json` och startas med `npm start`. Railway sätter `PORT` själv.

### 1. Skapa tjänsten

1. I Railway: **New Project → Deploy from GitHub repo** och välj `mx-training-calender`.
2. Railway hittar `railway.json` och bygger med Dockerfilen. Varje push till huvudgrenen ger en ny deploy.

### 2. Publik adress

Under tjänstens **Settings → Networking**, klicka **Generate Domain**. Då får sidan en adress som `https://<namn>.up.railway.app`. Den inloggade planen ligger på `/` och den publika kalendern på `/kalender`. En egen domän läggs till på samma ställe under **Custom Domain**.

### 3. Volym (viktigt)

Utan volym skrivs planen till containerns disk och försvinner vid varje ny deploy.

1. Lägg till en volym på tjänsten (högerklicka på tjänsten i projektvyn eller använd **⌘K → Volume**) och koppla den till tjänsten.
2. Sätt monteringssökvägen till t.ex. `/data`.
3. Deploya om. Railway sätter då `RAILWAY_VOLUME_MOUNT_PATH=/data` och servern skriver dit automatiskt.

Om volymen saknas, eller om `DATA_DIR` pekar utanför volymen, visar sidan en röd varning och loggen skriver `VARNING: ... ligger inte på en Railway-volym` vid start.

### 4. Miljövariabler

Sätts under tjänstens **Variables**.

| Variabel | Krävs | Beskrivning |
| --- | --- | --- |
| `ADMIN_USER` | Ja | Användarnamn för inloggning. |
| `ADMIN_PASSWORD` | Ja | Lösenord för inloggning. Ska bara finnas i Railway, aldrig i git. |
| `SESSION_SECRET` | Ja | Lång slumpsträng som signerar inloggningskakan, t.ex. från `openssl rand -hex 32`. Saknas den skapas en ny vid varje start och alla loggas ut. |
| `DATA_DIR` | Nej | Var planen sparas. Lämna tom så används volymen (`RAILWAY_VOLUME_MOUNT_PATH`). Sätt bara om du vill använda en undermapp, t.ex. `/data/mx`. |
| `RAILWAY_VOLUME_MOUNT_PATH` | Nej | Sätts av Railway när en volym är kopplad. Sätt den inte själv. |

Ordningen är: `DATA_DIR` om den är satt, annars volymens sökväg, annars `data/` i appmappen. Vid start loggar servern vilka variabler som är satta och vilken `DATA_DIR` som används, så det går att kontrollera i **Deploy Logs**.

### 5. Var datan ligger

Med en volym på `/data` och tom `DATA_DIR`:

- `/data/plan.json` är den aktuella planen. Den skrivs först till `plan.json.tmp` och byts sedan ut, så en krasch mitt i en sparning förstör inte filen.
- `/data/backups/plan-ÅÅÅÅ-MM-DD.json` är en kopia per dag. Varje sparning skriver över dagens kopia, så den innehåller dagens senaste läge. Gamla kopior rensas inte automatiskt.

För att komma åt filerna, kör `railway ssh` med [Railway CLI](https://docs.railway.com/guides/cli) och titta i `/data`. Enklast för en egen backup är annars **Inställningar → Exportera** i appen, och **Importera fil** på samma ställe läser in en kopia igen.

Vid start loggar servern också vilken plan som laddades (version, antal tävlingar och pass), så det syns direkt i Railway-loggen att planen finns kvar efter en deploy. Skulle `plan.json` ändå gå sönder används senaste dagskopian i `backups/`.

## Tester

```bash
npm test
```

Testerna kontrollerar att planen sparas och läses rätt, och startar om servern mot samma mapp för att se att alla ändringar finns kvar.
