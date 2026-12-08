// UI translations. Swedish is the default; the chosen language is remembered
// per device in localStorage and shared by the private app, the public
// calendar and the login page.
//
// Stored plan values (competition types, statuses, training types) keep their
// Swedish keys in plan.json and are only translated for display.
(function(){
  const STORAGE_KEY = 'enduro-lang';
  const LANGS = {sv: 'Svenska', en: 'English'};

  const STRINGS = {
    sv: {
      'locale': 'sv-SE',
      'title.app': 'Enduro 2027 – säsongsplan',
      'title.login': 'Enduro 2027 · Logga in',
      'lang.label': 'Språk',

      'nav.oversikt': 'Översikt & tid',
      'nav.kalender': 'Kalender',
      'nav.tavlingar': 'Tävlingar',
      'nav.traning': 'Träningspass',
      'nav.installningar': 'Inställningar',
      'logout': 'Logga ut',
      'login': 'Logga in',

      'storage.warn': '<b>Planen sparas inte permanent.</b> Servern skriver till en mapp som inte ligger på en Railway-volym, så allt försvinner vid nästa deploy. Lägg till en volym på tjänsten och sätt <code>DATA_DIR</code> till volymens sökväg, t.ex. <code>/data</code>.',

      'ov.title': 'Översikt 2027',
      'ov.sub': 'Planerad och genomförd träningstid, jämfört med veckomålet.',
      'ov.chartTitle': 'Träningstimmar per månad',
      'ov.planned': 'Planerat',
      'ov.done': 'Genomfört',
      'ov.goalWeekly': 'Mål (veckomål)',
      'ov.showTable': 'Visa som tabell',
      'ov.perType': 'Per träningstyp',
      'ov.upcoming': 'Kommande tävlingar',
      'ov.kpiPlanned': 'Planerad träning',
      'ov.kpiPlannedSub': '{n} pass · snitt {avg} h/vecka',
      'ov.kpiDone': 'Genomförd träning',
      'ov.kpiDoneSub': '{pct} % av planerat',
      'ov.kpiDoneSoFar': ' · {pct} % av passen hittills',
      'ov.kpiGoal': 'Årsmål ({h} h/vecka)',
      'ov.kpiGoalSub': 'Planen täcker {pct} % av målet',
      'ov.kpiComps': 'Tävlingar',
      'ov.kpiCompsSub': 'SM {sm} · lokala {lokal} · klassiker {klassiker} · andra {annan}',
      'ov.kpiCamps': 'Läger / träningshelger',
      'ov.kpiCampsHours': 'Körtid tävling/läger {h} h',
      'ov.kpiCampsHint': 'Ange körtid på eventen för att räkna in den',
      'ov.tipPlanned': '{h} h ({n} pass)',
      'ov.goal': 'Mål',
      'ov.comps': 'Tävlingar',
      'ov.month': 'Månad',
      'ov.sessions': 'Pass',
      'ov.total': 'Totalt',
      'ov.type': 'Typ',
      'ov.shareDone': 'Andel klart',
      'ov.noTrainings': 'Inga träningspass inlagda än.',
      'ov.noUpcoming': 'Inga kommande tävlingar.',

      'cal.privateTitle': 'Träningskalender 2027',
      'cal.publicTitle': 'Tävlingskalender 2027',
      'cal.publicLink': 'Publik kalender ↗',
      'cal.showOther': 'Visa ej valda tävlingar',
      'cal.onlyWeekend': 'Visa bara helger',
      'cal.filterShow': 'Visa',
      'cal.showAll': 'Tävlingar och pass',
      'cal.showComps': 'Bara tävlingar',
      'cal.showTrainings': 'Bara träningspass',
      'cal.compType': 'Tävlingstyp',
      'cal.allCompTypes': 'Alla tävlingstyper',
      'cal.trainStatus': 'Status för pass',
      'cal.trainType': 'Träningstyp',
      'cal.allTrainTypes': 'Alla träningstyper',
      'cal.resetFilters': 'Rensa filter',
      'cal.privateHint': 'Tävlingar du deltar i och alla dina pass. Klicka på en dag för att lägga till. Kolumnen Träning = genomfört/planerat.',
      'cal.publicHint': 'Alla tävlingar och event under 2027.',
      'cal.publicEmpty': 'Inga tävlingar är inlagda för 2027 än. Titta in igen senare.',
      'cal.legendTraining': 'Träningspass',
      'cal.legendHoliday': 'Röd dag',
      'cal.week': 'Vecka',
      'cal.training': 'Träning',
      'cal.readonlyTitle': 'Kalendern är skrivskyddad',
      'cal.readonlyText': 'Logga in för att lägga till eller ändra tävlingar och träningspass.',

      'tr.allSessions': 'Alla pass',
      'tr.open': 'Ej genomförda',
      'tr.done': 'Genomförda',

      'comps.title': 'Tävlingar & event',
      'comps.onlyMine': 'Bara de jag deltar i',
      'comps.add': '+ Ny tävling / event',
      'comps.sub': 'Tävlingarna här är gemensamma för alla och syns i den publika kalendern, utom de som är märkta "bara du". Bocka i <b>Deltar</b> för dem du ska köra, så hamnar de i din träningskalender (status Planerad, Anmäld eller Genomförd).',
      'comps.allTypes': 'Alla typer',
      'comps.raceDays': 'Tävlingsdagar, de jag deltar i',
      'comps.registered': '{n} anmälda',
      'comps.empty': 'Inga tävlingar inlagda än. Börja med SM-deltävlingarna och fyll sedan på med lokala tävlingar.',
      'comps.colJoin': 'Deltar',
      'comps.colDate': 'Datum',
      'comps.colWeek': 'V.',
      'comps.colName': 'Namn',
      'comps.colType': 'Typ',
      'comps.colPlace': 'Plats',
      'comps.colStatus': 'Status',
      'comps.colHours': 'Körtid',
      'comps.colGap': 'Sedan förra',
      'comps.sameWeek': '⚠ Samma vecka som {names}',
      'comps.gapWeeks': '{n} v',
      'comps.gapDays': '{n} d',
      'comps.confirmLeave': '{name} är {status}. Ta bort den ur träningskalendern ändå?',

      'train.title': 'Träningspass',
      'train.addSingle': '+ Enstaka pass',
      'train.recurring': 'Lägg in återkommande pass',
      'train.type': 'Typ',
      'train.hoursPer': 'Timmar per pass',
      'train.from': 'Från',
      'train.to': 'Till',
      'train.skipComp': 'Hoppa över dagar med tävling/event',
      'train.skipHol': 'Hoppa över röda dagar',
      'train.create': 'Skapa pass',
      'train.pickDay': 'Välj minst en veckodag.',
      'train.created': 'Skapade {n} pass ({h} h).',
      'train.wholeYear': 'Hela året',
      'train.allTypes': 'Alla typer',
      'train.sum': '{n} pass · <b style="color:var(--text)">{done}</b> av {total} h genomförda',
      'train.empty': 'Inga pass att visa. Lägg in återkommande kvälls- och helgpass ovan, eller klicka på en dag i kalendern.',
      'train.weekDone': 'Bocka av veckan',
      'train.edit': 'Ändra',
      'train.doneLabel': 'Genomfört',

      'set.title': 'Inställningar',
      'set.sub': 'Planen sparas på servern och syns på alla enheter där du är inloggad. Servern sparar också en kopia per dag. Med export/import kan du flytta in data från den fristående HTML-filen.',
      'set.goals': 'Mål och träningstyper',
      'set.weeklyTarget': 'Veckomål, träningstimmar',
      'set.types': 'Träningstyper (en per rad)',
      'set.save': 'Spara',
      'set.saved': 'Sparat.',
      'set.backup': 'Backup',
      'set.export': 'Exportera (JSON)',
      'set.import': 'Importera fil…',
      'set.wipe': 'Rensa all data',
      'set.confirmImport': 'Ersätta nuvarande data med {comps} tävlingar och {trainings} pass från filen?',
      'set.importFailed': 'Kunde inte läsa filen.',
      'set.confirmWipe': 'Ta bort alla dina träningspass, egna tävlingar, statusar och anteckningar? Tävlingarna i den gemensamma kalendern finns kvar. Exportera gärna en backup först.',

      'dlg.comp': 'Tävling / event',
      'dlg.training': 'Träningspass',
      'dlg.delete': 'Ta bort',
      'dlg.cancel': 'Avbryt',
      'dlg.save': 'Spara',
      'dlg.close': 'Stäng',
      'dlg.confirmDelete': 'Ta bort?',
      'dlg.newComp': 'Ny tävling / event',
      'dlg.editComp': 'Redigera tävling / event',
      'dlg.name': 'Namn',
      'dlg.namePlaceholder': 't.ex. SM-deltävling 1',
      'dlg.type': 'Typ',
      'dlg.status': 'Status',
      'dlg.from': 'Från',
      'dlg.toMulti': 'Till (om flera dagar)',
      'dlg.place': 'Plats',
      'dlg.raceHours': 'Körtid (h, valfritt)',
      'dlg.noteResult': 'Anteckning / resultat',
      'dlg.newTraining': 'Nytt träningspass',
      'dlg.editTraining': 'Redigera träningspass',
      'dlg.date': 'Datum',
      'dlg.hours': 'Timmar',
      'dlg.done': 'Genomfört',
      'dlg.note': 'Anteckning',
      'dlg.series': 'Ingår i en serie med {n} pass.',
      'dlg.deleteSeries': 'Ta bort detta och kommande ej genomförda ({n})',
      'dlg.confirmDeleteSeries': 'Ta bort detta pass och alla kommande ej genomförda pass i serien?',
      'dlg.week': 'vecka {n}',

      'sync.saving': 'Sparar…',
      'sync.saved': 'Sparat',
      'sync.savedAt': 'Sparat {when}',
      'sync.retry': 'Kunde inte spara, försöker igen…',
      'sync.offline': 'Offline, visar senast sparade kopia',
      'sync.conflict': 'Planen har ändrats från en annan enhet. Den senaste versionen laddas, gör om din senaste ändring.',

      'weekShort': 'v.{n}',

      'ct.SM': 'SM-deltävling',
      'ct.Lokal': 'Lokal tävling',
      'ct.Klassiker': 'Klassikerlopp',
      'ct.Annan': 'Annan tävling',
      'ct.Lager': 'Läger / träningshelg',

      'status.Idé': 'Idé',
      'status.Planerad': 'Planerad',
      'status.Anmäld': 'Anmäld',
      'status.Genomförd': 'Genomförd',
      'status.Struken': 'Struken',

      'months': ['januari','februari','mars','april','maj','juni','juli','augusti','september','oktober','november','december'],
      'monthsShort': ['jan','feb','mar','apr','maj','jun','jul','aug','sep','okt','nov','dec'],
      'days': ['Mån','Tis','Ons','Tor','Fre','Lör','Sön'],

      'hol.newYear': 'Nyårsdagen',
      'hol.epiphany': 'Trettondedag jul',
      'hol.goodFriday': 'Långfredag',
      'hol.easter': 'Påskdagen',
      'hol.easterMonday': 'Annandag påsk',
      'hol.mayDay': 'Första maj',
      'hol.ascension': 'Kristi himmelsfärd',
      'hol.pentecost': 'Pingstdagen',
      'hol.nationalDay': 'Nationaldagen',
      'hol.midsummerEve': 'Midsommarafton',
      'hol.midsummer': 'Midsommardagen',
      'hol.allSaints': 'Alla helgons dag',
      'hol.christmasEve': 'Julafton',
      'hol.christmas': 'Juldagen',
      'hol.boxingDay': 'Annandag jul',
      'hol.newYearsEve': 'Nyårsafton',

      'login.intro': 'Logga in för att se och ändra säsongsplanen.',
      'login.error': 'Fel användarnamn eller lösenord.',
      'login.username': 'Användarnamn',
      'login.password': 'Lösenord',
      'login.google': 'Logga in med Google',
      'login.or': 'eller med användarnamn och lösenord',
      'login.errorGoogle': 'Inloggningen med Google misslyckades. Försök igen.',
      'login.errorDenied': 'Det Google-kontot har inte tillgång. Be administratören lägga till din e-postadress.',
      'login.none': 'Ingen inloggning är inställd ännu. Se README för hur Google-inloggning sätts upp.',
      'user.admin': 'admin',
      'comps.private': 'bara du',
      'dlg.sharedLocked': 'Tävlingen finns i den gemensamma kalendern, så bara en administratör kan ändra namn, typ, datum och plats. Status, körtid och anteckning är dina egna.',
      'dlg.sharedAdmin': 'Namn, typ, datum och plats syns för alla i den gemensamma kalendern. Status, körtid och anteckning är dina egna.',
      'dlg.privateComp': 'Tävlingen syns bara för dig, inte i den gemensamma kalendern.'
    },

    en: {
      'locale': 'en-GB',
      'title.app': 'Enduro 2027 – season plan',
      'title.login': 'Enduro 2027 · Log in',
      'lang.label': 'Language',

      'nav.oversikt': 'Overview & time',
      'nav.kalender': 'Calendar',
      'nav.tavlingar': 'Competitions',
      'nav.traning': 'Training sessions',
      'nav.installningar': 'Settings',
      'logout': 'Log out',
      'login': 'Log in',

      'storage.warn': '<b>The plan is not saved permanently.</b> The server writes to a folder that is not on a Railway volume, so everything is lost on the next deploy. Add a volume to the service and set <code>DATA_DIR</code> to the volume path, e.g. <code>/data</code>.',

      'ov.title': 'Overview 2027',
      'ov.sub': 'Planned and completed training time, compared with the weekly goal.',
      'ov.chartTitle': 'Training hours per month',
      'ov.planned': 'Planned',
      'ov.done': 'Completed',
      'ov.goalWeekly': 'Goal (weekly goal)',
      'ov.showTable': 'Show as table',
      'ov.perType': 'By training type',
      'ov.upcoming': 'Upcoming competitions',
      'ov.kpiPlanned': 'Planned training',
      'ov.kpiPlannedSub': '{n} sessions · avg {avg} h/week',
      'ov.kpiDone': 'Completed training',
      'ov.kpiDoneSub': '{pct} % of planned',
      'ov.kpiDoneSoFar': ' · {pct} % of sessions so far',
      'ov.kpiGoal': 'Yearly goal ({h} h/week)',
      'ov.kpiGoalSub': 'The plan covers {pct} % of the goal',
      'ov.kpiComps': 'Competitions',
      'ov.kpiCompsSub': 'Championship {sm} · local {lokal} · classic {klassiker} · other {annan}',
      'ov.kpiCamps': 'Camps / training weekends',
      'ov.kpiCampsHours': 'Riding time at races/camps {h} h',
      'ov.kpiCampsHint': 'Enter riding time on events to include it',
      'ov.tipPlanned': '{h} h ({n} sessions)',
      'ov.goal': 'Goal',
      'ov.comps': 'Competitions',
      'ov.month': 'Month',
      'ov.sessions': 'Sessions',
      'ov.total': 'Total',
      'ov.type': 'Type',
      'ov.shareDone': 'Share done',
      'ov.noTrainings': 'No training sessions added yet.',
      'ov.noUpcoming': 'No upcoming competitions.',

      'cal.privateTitle': 'Training calendar 2027',
      'cal.publicTitle': 'Competition calendar 2027',
      'cal.publicLink': 'Public calendar ↗',
      'cal.showOther': 'Show competitions I’m not in',
      'cal.onlyWeekend': 'Weekends only',
      'cal.filterShow': 'Show',
      'cal.showAll': 'Competitions and sessions',
      'cal.showComps': 'Competitions only',
      'cal.showTrainings': 'Training sessions only',
      'cal.compType': 'Competition type',
      'cal.allCompTypes': 'All competition types',
      'cal.trainStatus': 'Session status',
      'cal.trainType': 'Training type',
      'cal.allTrainTypes': 'All training types',
      'cal.resetFilters': 'Clear filters',
      'cal.privateHint': 'Competitions you take part in and all your sessions. Click a day to add something. The Training column = completed/planned.',
      'cal.publicHint': 'All competitions and events in 2027.',
      'cal.publicEmpty': 'No competitions have been added for 2027 yet. Check back later.',
      'cal.legendTraining': 'Training session',
      'cal.legendHoliday': 'Public holiday',
      'cal.week': 'Week',
      'cal.training': 'Training',
      'cal.readonlyTitle': 'The calendar is read-only',
      'cal.readonlyText': 'Log in to add or change competitions and training sessions.',

      'tr.allSessions': 'All sessions',
      'tr.open': 'Not completed',
      'tr.done': 'Completed',

      'comps.title': 'Competitions & events',
      'comps.onlyMine': 'Only the ones I’m in',
      'comps.add': '+ New competition / event',
      'comps.sub': 'The competitions here are shared by everyone and shown in the public calendar, except those marked "only you". Tick <b>Taking part</b> for the ones you will ride, and they appear in your training calendar (status Planned, Registered or Completed).',
      'comps.allTypes': 'All types',
      'comps.raceDays': 'Race days, the ones I’m in',
      'comps.registered': '{n} registered',
      'comps.empty': 'No competitions added yet. Start with the championship rounds, then add local competitions.',
      'comps.colJoin': 'Taking part',
      'comps.colDate': 'Date',
      'comps.colWeek': 'Wk',
      'comps.colName': 'Name',
      'comps.colType': 'Type',
      'comps.colPlace': 'Place',
      'comps.colStatus': 'Status',
      'comps.colHours': 'Riding time',
      'comps.colGap': 'Since previous',
      'comps.sameWeek': '⚠ Same week as {names}',
      'comps.gapWeeks': '{n} wk',
      'comps.gapDays': '{n} d',
      'comps.confirmLeave': '{name} is {status}. Remove it from the training calendar anyway?',

      'train.title': 'Training sessions',
      'train.addSingle': '+ Single session',
      'train.recurring': 'Add recurring sessions',
      'train.type': 'Type',
      'train.hoursPer': 'Hours per session',
      'train.from': 'From',
      'train.to': 'To',
      'train.skipComp': 'Skip days with a competition/event',
      'train.skipHol': 'Skip public holidays',
      'train.create': 'Create sessions',
      'train.pickDay': 'Pick at least one weekday.',
      'train.created': 'Created {n} sessions ({h} h).',
      'train.wholeYear': 'Whole year',
      'train.allTypes': 'All types',
      'train.sum': '{n} sessions · <b style="color:var(--text)">{done}</b> of {total} h completed',
      'train.empty': 'No sessions to show. Add recurring evening and weekend sessions above, or click a day in the calendar.',
      'train.weekDone': 'Tick off the week',
      'train.edit': 'Edit',
      'train.doneLabel': 'Completed',

      'set.title': 'Settings',
      'set.sub': 'The plan is saved on the server and shows on every device where you are logged in. The server also keeps a copy per day. With export/import you can move data in from the standalone HTML file.',
      'set.goals': 'Goals and training types',
      'set.weeklyTarget': 'Weekly goal, training hours',
      'set.types': 'Training types (one per line)',
      'set.save': 'Save',
      'set.saved': 'Saved.',
      'set.backup': 'Backup',
      'set.export': 'Export (JSON)',
      'set.import': 'Import file…',
      'set.wipe': 'Delete all data',
      'set.confirmImport': 'Replace the current data with {comps} competitions and {trainings} sessions from the file?',
      'set.importFailed': 'Could not read the file.',
      'set.confirmWipe': 'Delete all your training sessions, your own competitions, statuses and notes? Competitions in the shared calendar stay. Consider exporting a backup first.',

      'dlg.comp': 'Competition / event',
      'dlg.training': 'Training session',
      'dlg.delete': 'Delete',
      'dlg.cancel': 'Cancel',
      'dlg.save': 'Save',
      'dlg.close': 'Close',
      'dlg.confirmDelete': 'Delete?',
      'dlg.newComp': 'New competition / event',
      'dlg.editComp': 'Edit competition / event',
      'dlg.name': 'Name',
      'dlg.namePlaceholder': 'e.g. Championship round 1',
      'dlg.type': 'Type',
      'dlg.status': 'Status',
      'dlg.from': 'From',
      'dlg.toMulti': 'To (if several days)',
      'dlg.place': 'Place',
      'dlg.raceHours': 'Riding time (h, optional)',
      'dlg.noteResult': 'Note / result',
      'dlg.newTraining': 'New training session',
      'dlg.editTraining': 'Edit training session',
      'dlg.date': 'Date',
      'dlg.hours': 'Hours',
      'dlg.done': 'Completed',
      'dlg.note': 'Note',
      'dlg.series': 'Part of a series of {n} sessions.',
      'dlg.deleteSeries': 'Delete this and upcoming uncompleted ({n})',
      'dlg.confirmDeleteSeries': 'Delete this session and all upcoming uncompleted sessions in the series?',
      'dlg.week': 'week {n}',

      'sync.saving': 'Saving…',
      'sync.saved': 'Saved',
      'sync.savedAt': 'Saved {when}',
      'sync.retry': 'Could not save, retrying…',
      'sync.offline': 'Offline, showing the last saved copy',
      'sync.conflict': 'The plan was changed on another device. The latest version will be loaded; please redo your last change.',

      'weekShort': 'W{n}',

      'ct.SM': 'Swedish Championship round',
      'ct.Lokal': 'Local competition',
      'ct.Klassiker': 'Classic race',
      'ct.Annan': 'Other competition',
      'ct.Lager': 'Camp / training weekend',

      'status.Idé': 'Idea',
      'status.Planerad': 'Planned',
      'status.Anmäld': 'Registered',
      'status.Genomförd': 'Completed',
      'status.Struken': 'Dropped',

      'months': ['January','February','March','April','May','June','July','August','September','October','November','December'],
      'monthsShort': ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'],
      'days': ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'],

      'hol.newYear': 'New Year’s Day',
      'hol.epiphany': 'Epiphany',
      'hol.goodFriday': 'Good Friday',
      'hol.easter': 'Easter Sunday',
      'hol.easterMonday': 'Easter Monday',
      'hol.mayDay': 'May Day',
      'hol.ascension': 'Ascension Day',
      'hol.pentecost': 'Whit Sunday',
      'hol.nationalDay': 'National Day',
      'hol.midsummerEve': 'Midsummer Eve',
      'hol.midsummer': 'Midsummer Day',
      'hol.allSaints': 'All Saints’ Day',
      'hol.christmasEve': 'Christmas Eve',
      'hol.christmas': 'Christmas Day',
      'hol.boxingDay': 'Boxing Day',
      'hol.newYearsEve': 'New Year’s Eve',

      'login.intro': 'Log in to view and edit the season plan.',
      'login.error': 'Wrong username or password.',
      'login.username': 'Username',
      'login.password': 'Password',
      'login.google': 'Sign in with Google',
      'login.or': 'or with username and password',
      'login.errorGoogle': 'Signing in with Google failed. Please try again.',
      'login.errorDenied': 'That Google account does not have access. Ask the admin to add your email address.',
      'login.none': 'No login method is set up yet. See the README for how to set up Google sign-in.',
      'user.admin': 'admin',
      'comps.private': 'only you',
      'dlg.sharedLocked': 'This competition is in the shared calendar, so only an admin can change its name, type, dates and place. Status, riding time and note are your own.',
      'dlg.sharedAdmin': 'Name, type, dates and place are shown to everyone in the shared calendar. Status, riding time and note are your own.',
      'dlg.privateComp': 'Only you can see this competition; it is not in the shared calendar.'
    }
  };

  let lang = 'sv';
  try{ const saved = localStorage.getItem(STORAGE_KEY); if(STRINGS[saved]) lang = saved; }catch(e){}
  const listeners = [];

  // Look up a string and fill in {placeholders}. Falls back to Swedish, then the key.
  function t(key, vars){
    let s = STRINGS[lang][key] ?? STRINGS.sv[key] ?? key;
    if(vars && typeof s === 'string') s = s.replace(/\{(\w+)\}/g, (m, k) => vars[k] ?? m);
    return s;
  }

  // Translate static markup:
  //   data-i18n="key"            -> textContent
  //   data-i18n-html="key"       -> innerHTML (only for our own strings with markup)
  //   data-i18n-attr="attr:key;…" -> attributes such as aria-label or placeholder
  //   <html data-i18n-title="key"> -> document title
  function apply(root = document){
    document.documentElement.lang = lang;
    const titleKey = document.documentElement.dataset.i18nTitle;
    if(titleKey) document.title = t(titleKey);
    root.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = t(el.dataset.i18n); });
    root.querySelectorAll('[data-i18n-html]').forEach(el => { el.innerHTML = t(el.dataset.i18nHtml); });
    root.querySelectorAll('[data-i18n-attr]').forEach(el => {
      el.dataset.i18nAttr.split(';').forEach(pair => {
        const [attr, key] = pair.split(':').map(s => s.trim());
        if(attr && key) el.setAttribute(attr, t(key));
      });
    });
    root.querySelectorAll('select.langsel').forEach(sel => { sel.value = lang; });
  }

  function setLang(next){
    if(!STRINGS[next] || next === lang) return;
    lang = next;
    try{ localStorage.setItem(STORAGE_KEY, lang); }catch(e){}
    apply();
    listeners.forEach(fn => fn(lang));
  }

  // Fill and wire every <select class="langsel"> on the page.
  function initPickers(){
    document.querySelectorAll('select.langsel').forEach(sel => {
      sel.innerHTML = Object.entries(LANGS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
      sel.value = lang;
      sel.onchange = e => setLang(e.target.value);
    });
  }

  window.I18N = {
    t, apply, setLang, initPickers,
    get lang(){ return lang; },
    get locale(){ return t('locale'); },
    onChange(fn){ listeners.push(fn); }
  };
})();
