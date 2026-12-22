# MX Training Calender

Säsongsplanering för enduro: tävlingskalender, träningspass och uppföljning av träningstimmar för 2027.

## Vad finns

- **Översikt & tid:** planerade och genomförda träningstimmar per månad, jämfört med ett veckomål.
- **Kalender:** din träningskalender vecka för vecka, från idag till och med nästa år, med helger och röda dagar markerade. Den visar tävlingar du deltar i och alla dina träningspass. Välj *Senaste året* för att se gamla pass ett år bakåt, med den senaste veckan först. Klicka på en dag för att lägga till tävling eller pass.
- **Tävlingar:** alla tävlingar och event, även de du inte ska köra. Bocka i *Deltar* för att ta med en tävling i träningskalendern (status Planerad, Anmäld eller Genomförd räknas som deltar; Idé och Struken gör det inte).
- **Tävlingar:** SM-deltävlingar, lokala tävlingar, klassikerlopp, andra tävlingar och läger, med status (Idé, Planerad, Anmäld, Genomförd, Struken). Varnar när två tävlingar hamnar samma vecka.
- **Träningspass:** återkommande pass (t.ex. tisdag och torsdag kväll plus lördag) som kan hoppa över tävlingsdagar. Bocka av pass för pass eller en hel vecka.
- **Utmärkelser:** hälsningar från enduro- och crosshjältar, med extra många från Norden, när du har genomfört en viss andel av säsongens träning (var femte procent) eller ett visst antal tävlingar (status Genomförd). 100 % är årets planerade timmar, men minst årsmålet (veckomål × 52). Reglerna finns i `public/achievements.js` och texterna i `public/i18n.js`.

## Användare

Flera personer kan använda sidan, var och en med sitt eget Google- eller Apple-konto (eller, för ägaren, användarnamn och lösenord).

- **Gemensamt:** tävlingskatalogen, alltså vilka tävlingar som finns (namn, typ, datum och plats). Den visas publikt och skrivskyddat på `/kalender`, och den som inte är inloggad hamnar där.
- **Eget för varje användare:** om du deltar och med vilken status, körtid och anteckning per tävling, alla träningspass, inställningar (veckomål, träningstyper) och egna tävlingar som bara du ser (märkta *bara du*). Inget av det syns för andra användare eller i den publika kalendern.
- **Admin:** bara administratörer ändrar katalogen. Deras nya tävlingar läggs i den gemensamma kalendern, och ändringar och borttagningar gäller alla. Andra användare kan inte ändra namn, typ, datum eller plats på gemensamma tävlingar, och deras nya tävlingar blir privata. Administratörer är ägarkontot (se nedan) och alla e-postadresser i `ADMIN_EMAIL`.

Lösenordsinloggningen stoppas i en kvart efter tio misslyckade försök från samma adress, eller hundra totalt. Google och Apple påverkas inte.

### Ägarkontot och planen från före fleranvändarstödet

Planen som fanns innan (i `plan.json`) flyttas vid första starten till ägarkontot: tävlingarna blir den gemensamma katalogen, och status, körtider, anteckningar, pass och inställningar blir ägarens egna. Ingenting försvinner, och `plan.json` lämnas orörd som en extra kopia.

Ägarkontot nås på två sätt:

- med `ADMIN_USER` och `ADMIN_PASSWORD` som tidigare, och
- med Google: den första inloggningen med den **första** adressen i `ADMIN_EMAIL` kopplas till ägarkontot.

Sätt alltså `ADMIN_EMAIL` till din egen Gmail-adress innan du loggar in med Google första gången. (Gjorde du det i efterhand flyttas inloggningen ändå till ägarkontot nästa gång du loggar in.)

Vem som får logga in styrs av `ALLOWED_EMAILS`. Lämna den tom så kan alla med ett Google- eller Apple-konto skapa ett eget konto.

Loggar någon in med Apple och samma e-postadress som på ett befintligt Google-konto (eller tvärtom) öppnas samma konto. Den som döljer sin e-postadress hos Apple får ett eget konto.

### Radera sitt konto

Under **Inställningar → Konto**, eller i appen MX Training, kan alla utom ägaren radera sitt konto. Då tas kontot, planen och alla dagskopior bort, anslutna telefoner kopplas från och Apple-inloggningen återkallas.

## Appen MX Training

iPhone-appen MX Training kan anslutas till ett konto här. Appen visar då kontots tävlingar (de du deltar i) och träningspass i sin kalender, och ett avslutat pass i appen kan läggas till här som genomfört, eller bocka av ett planerat pass samma dag.

- Anslutningen startar i appen, som öppnar `/app/connect` i webbläsaren. Där loggar man in som vanligt, eller skapar ett konto med Google eller Apple, och godkänner. Appen ser aldrig inloggningen eller lösenordet.
- Appen får en egen nyckel som bara fungerar mot `/api/app/...`. På servern sparas bara nyckelns hash, i `users.json`. Den försvinner när man kopplar från i appen, kopplar från alla telefoner under **Inställningar → Anslutna telefoner**, eller när användaren tas bort.
- Anteckningar, inställningar och andra användares data skickas inte till appen.

Koden finns i `app-api.js`. Inga nya miljövariabler behövs, men `ALLOWED_EMAILS` och Google-lägena *Testing*/*Publish app* gäller även den som ansluter från appen.

## Lagring

Planen sparas på servern i `DATA_DIR/plan.json` (standard `data/`), och en kopia per dag läggs i `DATA_DIR/backups/`. Webbläsaren har en lokal kopia så att sidan visas direkt, och ändringar syns på alla enheter där man är inloggad. Ändras planen från två enheter samtidigt vinner den som sparade först, och den andra får ladda om.

En användares plan får vara högst 1 MB. En plan som redan är större går att spara så länge den inte växer.

Under Inställningar finns export och import av JSON, t.ex. för att flytta in data från en tidigare version.

## Köra lokalt

Kopiera `.env.example` till `.env` och fyll i `SESSION_SECRET` och antingen `ADMIN_USER`/`ADMIN_PASSWORD` eller Google-variablerna (se nedan). Lösenord och hemligheter ska inte ligga i git.

För Google-inloggning lokalt: lägg även till `http://localhost:3000/auth/google/callback` som godkänd omdirigerings-URI på OAuth-klienten.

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

### 4. Google-inloggning

Görs en gång i [Google Cloud Console](https://console.cloud.google.com/). Det kostar inget.

1. Välj eller skapa ett projekt (t.ex. *Enduro 2027*) i projektväljaren högst upp.
2. Öppna **Google Auth Platform** (sök på "Google Auth Platform" eller gå till **APIs & Services → OAuth consent screen**). Klicka **Get started** om det är första gången:
   - **App information:** appnamn (det användarna ser, t.ex. *Enduro 2027*) och din e-post som supportadress.
   - **Audience:** välj **External**.
   - **Contact information:** din e-post. Godkänn villkoren och klicka **Create**.
3. Under **Audience**: appen startar i läget *Testing*, där bara adresser du lägger till under **Test users** kan logga in (högst 100). Vill du att vem som helst med ett Google-konto ska kunna logga in, klicka **Publish app**. Appen frågar bara efter namn och e-post (`openid email profile`), så ingen granskning från Google behövs.
4. Under **Clients**, klicka **Create client**:
   - **Application type:** *Web application*, namn t.ex. *Railway*.
   - **Authorized redirect URIs:** lägg till `https://<din-domän>/auth/google/callback`, alltså adressen från *2. Publik adress*, t.ex. `https://enduro.up.railway.app/auth/google/callback`. Har du en egen domän, lägg till den också. Lägg gärna till `http://localhost:3000/auth/google/callback` för att testa lokalt.
   - Klicka **Create**. Kopiera **Client ID** och **Client secret** direkt; hemligheten visas bara den här gången (annars skapar du en ny under klienten).
5. I Railway, under tjänstens **Variables**, sätt `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` och `ADMIN_EMAIL` (din egen Google-adress) och deploya.
6. Öppna `/login`. Knappen **Logga in med Google** syns nu. Vid start skriver loggen `Inloggning: Google på`.

Omdirigerings-URI:n byggs av adressen sidan nås på (Railway skickar med `https`). Om Google svarar `redirect_uri_mismatch` stämmer adressen inte exakt med den du lagt in i steg 4; sätt då `GOOGLE_REDIRECT_URI` till exakt samma adress som i Google.

### 5. Apple-inloggning

Kräver ett betalt Apple Developer-konto. Apple vill att appar med Google-inloggning också erbjuder ett likvärdigt alternativ. Görs i [Certificates, Identifiers & Profiles](https://developer.apple.com/account/resources/identifiers/list):

1. Under **Identifiers**, öppna appens App ID (`se.ladenfors.mxtraining`), kryssa i **Sign in with Apple** och spara.
2. Skapa en ny identifierare av typen **Services IDs**, t.ex. `se.ladenfors.mxtraining.planner`. Öppna den, kryssa i **Sign in with Apple** och klicka **Configure**:
   - **Primary App ID:** appens App ID.
   - **Domains and Subdomains:** domänen utan `https://`, t.ex. `enduro.up.railway.app`.
   - **Return URLs:** `https://<din-domän>/auth/apple/callback`.
3. Under **Keys**, skapa en nyckel med **Sign in with Apple** påslaget och appens App ID valt. Ladda ner `.p8`-filen. Det går bara en gång.
4. I Railway, sätt `APPLE_CLIENT_ID` (Services ID), `APPLE_TEAM_ID`, `APPLE_KEY_ID` (nyckelns id) och `APPLE_PRIVATE_KEY` (hela innehållet i `.p8`-filen) och deploya.
5. Öppna `/login`. Knappen **Logga in med Apple** syns nu. Vid start skriver loggen `Apple på`.

Det går inte att testa mot Apple på `localhost`, eftersom Apple kräver en riktig domän.

### 6. Miljövariabler

Sätts under tjänstens **Variables**.

| Variabel | Krävs | Beskrivning |
| --- | --- | --- |
| `GOOGLE_CLIENT_ID` | För Google | OAuth-klientens Client ID (se *Google-inloggning*). |
| `GOOGLE_CLIENT_SECRET` | För Google | OAuth-klientens Client secret. Ska bara finnas i Railway, aldrig i git. |
| `APPLE_CLIENT_ID` | För Apple | Services ID (se *Apple-inloggning*). |
| `APPLE_TEAM_ID` | För Apple | Team ID i Apple Developer-kontot. |
| `APPLE_KEY_ID` | För Apple | Nyckelns id. |
| `APPLE_PRIVATE_KEY` | För Apple | Innehållet i `.p8`-filen. Radbrytningar får skrivas som `\n`. Ska bara finnas i Railway, aldrig i git. |
| `APPLE_REDIRECT_URI` | Nej | Sätt bara om adressen behöver skilja sig från den sidan nås på, t.ex. `https://enduro.up.railway.app/auth/apple/callback`. |
| `ADMIN_EMAIL` | Rekommenderas | Kommaseparerade Google-adresser som är administratörer och får ändra den gemensamma tävlingskatalogen. Den första adressen tar över planen från före fleranvändarstödet. |
| `ALLOWED_EMAILS` | Nej | Begränsa vem som får logga in med Google eller Apple: kommaseparerade adresser och/eller domäner som `@klubben.se`. Tom = alla med ett Google-konto. Administratörer släpps alltid in. |
| `GOOGLE_REDIRECT_URI` | Nej | Sätt bara om Google klagar på `redirect_uri_mismatch`, t.ex. `https://enduro.up.railway.app/auth/google/callback`. |
| `ADMIN_USER` | Nej | Användarnamn för ägarkontots lösenordsinloggning. Lämna tom (tillsammans med `ADMIN_PASSWORD`) för att bara använda Google. |
| `ADMIN_PASSWORD` | Nej | Lösenord för ägarkontot. Ska bara finnas i Railway, aldrig i git. |
| `SESSION_SECRET` | Ja | Lång slumpsträng som signerar inloggningskakorna, t.ex. från `openssl rand -hex 32`. Saknas den skapas en ny vid varje start och alla loggas ut. |
| `DATA_DIR` | Nej | Var planen sparas. Lämna tom så används volymen (`RAILWAY_VOLUME_MOUNT_PATH`). Sätt bara om du vill använda en undermapp, t.ex. `/data/mx`. |
| `RAILWAY_VOLUME_MOUNT_PATH` | Nej | Sätts av Railway när en volym är kopplad. Sätt den inte själv. |

Ordningen är: `DATA_DIR` om den är satt, annars volymens sökväg, annars `data/` i appmappen. Vid start loggar servern vilka variabler som är satta och vilken `DATA_DIR` som används, så det går att kontrollera i **Deploy Logs**.

### 7. Var datan ligger

Med en volym på `/data` och tom `DATA_DIR`:

- `/data/catalogue.json` är den gemensamma tävlingskatalogen.
- `/data/users.json` är användarkontona (Google- och Apple-id, e-post, namn).
- `/data/users/<id>/plan.json` är en användares egen plan: deltagande och anteckningar per tävling, egna tävlingar, pass och inställningar. Ägarkontot har id `owner`.
- `/data/plan.json` är planen från före fleranvändarstödet. Den läses bara vid flytten till ägarkontot och skrivs aldrig mer.
- Varje fil skrivs först till en temporär fil och byts sedan ut, så en krasch mitt i en sparning förstör inte filen. Bredvid varje fil finns `backups/<namn>-ÅÅÅÅ-MM-DD.json`, en kopia per dag med dagens senaste läge. Gamla kopior rensas inte automatiskt.

För att ta bort en användare åt någon, ta bort raden i `users.json` och mappen `users/<id>/`. Kontots uppgifter finns då kvar i dagskopiorna av `users.json`. De försvinner när användaren själv raderar kontot.

För att komma åt filerna, kör `railway ssh` med [Railway CLI](https://docs.railway.com/guides/cli) och titta i `/data`. Enklast för en egen backup är annars **Inställningar → Exportera** i appen, och **Importera fil** på samma ställe läser in en kopia igen.

Vid start loggar servern också katalogens version, antal tävlingar och antal användare, så det syns direkt i Railway-loggen att datan finns kvar efter en deploy. Skulle en fil ändå gå sönder används senaste dagskopian i `backups/`.

## Tester

```bash
npm test
```

Testerna kontrollerar att planen sparas och läses rätt, att den gamla planen flyttas till ägarkontot utan förlust, att användare inte ser varandras data, att bara administratörer ändrar katalogen och att Google-inloggningen kräver rätt state. De startar också om servern mot samma mapp för att se att alla ändringar finns kvar. Google ersätts av en låtsasleverantör i testerna, så de behöver inget nätverk.
