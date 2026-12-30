/**
 * What changed in each eigenEnterprise release, in plain words for the people who use it
 * (owner, 2026-12-17: boxes are upgraded behind the scenes, so people should see that it
 * happened and what is new). Shown in the bell after an upgrade, on What's new (/whats-new)
 * and through kernel.whats_new.
 *
 * Every release adds its entry in the release commit, newest first, in English and German
 * (`en`/`de`, line for line): changelog.spec.ts fails the release gate when package.json's
 * version has none. Write for a person using the app, not for a developer: what they can now do or will notice, one line each, no tool names,
 * file paths or internals. Module updates shipped with the release belong here too.
 */

import { getLocale, type Locale } from '$lib/paraglide/runtime'

export type ChangelogEntry = {
  /** x.y.z, as package.json. */
  version: string
  /** YYYY-MM-DD, the day the release was tagged. */
  date: string
  /** The changes in the reader's language (the ambient Paraglide locale). */
  readonly changes: readonly string[]
}

/** A release as written: every change in English and German, line for line. */
type WrittenEntry = {
  version: string
  date: string
  en: readonly string[]
  de: readonly string[]
}

/** The entry whose `changes` are read in the current locale each time; fails loud on a missing translation. */
function entry(written: WrittenEntry): ChangelogEntry {
  if (written.de.length !== written.en.length) {
    throw new Error(`changelog ${written.version}: ${written.en.length} English changes but ${written.de.length} German ones`)
  }
  const byLocale: Readonly<Record<Locale, readonly string[]>> = { en: written.en, de: written.de }
  return {
    version: written.version,
    date: written.date,
    get changes() {
      return byLocale[getLocale()]
    },
  }
}

export const CHANGELOG: readonly ChangelogEntry[] = [
  entry({
    version: '0.6.26',
    date: '2026-12-30',
    en: [
      'Co-workers keep going on their own: a job can wait for an approval, a reply, an answer by mail or a date, and then continues in the same conversation. Open jobs are on the co-worker\'s page, where you can stop them.',
      'Co-workers can notice things by themselves: new channel messages, shared mail, overdue tasks, the calendar and customers. This is off until an admin switches it on, and what they do unasked is only reading and preparing.',
      'Co-workers have a browser of their own. You can watch it live, take over to sign in and hand it back. Sending or changing something on a website asks you every single time.',
      'Co-workers write down how a kind of job is done and share it with each other. Admins can read, edit and switch off these procedures.',
      'Passwords and keys you type are taken out before anything goes to the AI and kept encrypted on your own server. Settings has a new page, Passwords and keys, where you can name them, show and copy them, and share them with colleagues to use. You see your own; the owner and admins see all of them.',
      'The email editor is new: type straight into the email, choose from 18 designed sections and several layouts in your own brand, or say in words what you want to send. Checks, recipients and time are in the editor too, and emails save themselves unless they are already in use.',
      'Brand reads your website into one finished design system with your real colours, fonts, logo and parts, instead of three suggestions. Leave out what does not belong before you take it.',
      'The assistant finds earlier chats by any word, including those of your colleagues: chats with the assistant are open inside the company. Only the person who started a chat can continue it.',
      'Calendar: answering an invitation, and moving or deleting an event with a call, no longer ends in an error. Connected calendars update by themselves again.',
      'You can stop sharing your mouse movements, in the menu at the foot of the sidebar.',
      'Right after an update, pages no longer show an error for a few seconds.',
    ],
    de: [
      'KI-Kolleg:innen arbeiten von selbst weiter: Eine Aufgabe kann auf eine Freigabe, eine Antwort, eine Mail oder ein Datum warten und geht dann in derselben Unterhaltung weiter. Offene Aufgaben stehen auf der Seite der KI-Kolleg:in und lassen sich dort stoppen.',
      'KI-Kolleg:innen können selbst etwas bemerken: neue Nachrichten in Kanälen, gemeinsame Mails, überfällige Aufgaben, Kalender und Kunden. Das ist aus, bis ein Admin es einschaltet, und ungefragt lesen und bereiten sie nur vor.',
      'KI-Kolleg:innen haben einen eigenen Browser. Du kannst live zusehen, zum Anmelden übernehmen und ihn zurückgeben. Bevor auf einer Website etwas abgeschickt oder geändert wird, wirst du jedes Mal gefragt.',
      'KI-Kolleg:innen schreiben auf, wie eine Art von Aufgabe erledigt wird, und teilen das untereinander. Admins können diese Abläufe lesen, ändern und abschalten.',
      'Passwörter und Schlüssel, die du eintippst, werden herausgenommen, bevor etwas an die KI geht, und verschlüsselt auf eurem eigenen Server aufbewahrt. In den Einstellungen gibt es dafür die neue Seite Passwörter und Schlüssel: Dort kannst du sie benennen, anzeigen, kopieren und für Kolleg:innen zur Nutzung freigeben. Du siehst deine eigenen, Inhaber:innen und Admins sehen alle.',
      'Der E-Mail-Editor ist neu: Schreib direkt in die E-Mail, wähle aus 18 gestalteten Abschnitten und mehreren Layouts in eurer Marke, oder sag in Worten, was du verschicken möchtest. Prüfung, Empfänger und Zeitpunkt sind ebenfalls im Editor, und E-Mails speichern sich selbst, solange sie noch nicht im Einsatz sind.',
      'Marke liest eure Website in ein fertiges Designsystem mit euren echten Farben, Schriften, Logo und Bausteinen ein, statt drei Vorschläge zu machen. Was nicht dazugehört, lässt du vor dem Übernehmen weg.',
      'Der Assistent findet frühere Chats über jedes Wort, auch die deiner Kolleg:innen: Chats mit dem Assistenten sind in der Firma offen. Weiterführen kann einen Chat nur, wer ihn begonnen hat.',
      'Kalender: Eine Einladung zu beantworten oder einen Termin mit Anruf zu verschieben oder zu löschen, endet nicht mehr in einem Fehler. Verbundene Kalender aktualisieren sich wieder von selbst.',
      'Du kannst abschalten, dass andere deine Mausbewegungen sehen, im Menü unten in der Seitenleiste.',
      'Direkt nach einem Update zeigen Seiten nicht mehr für ein paar Sekunden einen Fehler.',
    ],
  }),
  entry({
    version: '0.6.25',
    date: '2026-12-29',
    en: [
      'New in Brand: the design system. Your logo, pictures, colours, fonts and rules in one place, and social posts and emails are made from it. New emails start with your own sections, corners and voice.',
      'New in Brand: customer personas. Describe the people your company works for, how their day looks and how to reach them; every line says whether it is first-hand, from a study or a guess. Brand is now an entry of its own in the sidebar.',
      'Email: save a signature for each mailbox and new mails, replies and forwards start with it. A whole conversation can be saved as a PDF.',
      '"Not spam" is remembered: later mails from that sender go to the inbox when they are provably from them. The number beside Email follows at once when you read, move or delete mail, and "Delete forever" in Email\'s trash works again.',
      'Messages: delete or hide chats, and a link or notification opens the conversation right away. The message field looks like the one in the assistant, with formatting and attachments in their own menus.',
      'Deals have a next step. Deals and contacts show in words and colour what is overdue, due today or has no next step, and stages are coloured labels in lists, boards and pages.',
      'Drive suggests files and folders while you type, even with typos. Nothing in Drive can be deleted forever any more: files stay in the trash until you restore them.',
      'The calendar shows a line for the current time, and on a phone the week shows all its days at once.',
      'The dashboard appears in one piece and no longer jumps while loading. Reminders, Drive and lists of people, companies and deals are easier to use on a phone, and the help bubble no longer covers the send button.',
      'Opening Calls marks missed calls as seen.',
      'If eigenEnterprise hosts your company, owners and admins can see under Settings exactly what your server reports to eigenEnterprise Cloud: counts and technical state, never content or the names of people. The report now also counts sign-ins, active days and server errors.',
    ],
    de: [
      'Neu in Marke: das Designsystem. Logo, Bilder, Farben, Schriften und Regeln an einem Ort, und Social-Media-Beiträge und E-Mails entstehen daraus. Neue E-Mails beginnen mit euren eigenen Abschnitten, Ecken und eurem Ton.',
      'Neu in Marke: Personas. Beschreibt die Menschen, für die eure Firma arbeitet, wie ihr Tag aussieht und wie ihr sie erreicht; an jeder Zeile steht, ob sie aus erster Hand, aus einer Studie oder geschätzt ist. Marke ist jetzt ein eigener Eintrag in der Seitenleiste.',
      'E-Mail: Speichere für jedes Postfach eine Signatur, und neue Mails, Antworten und Weiterleitungen beginnen damit. Eine ganze Unterhaltung lässt sich als PDF speichern.',
      '„Kein Spam“ wird gemerkt: Spätere Mails dieses Absenders kommen in den Posteingang, wenn sie nachweislich von ihm sind. Die Zahl neben E-Mail stimmt sofort, wenn du Mails liest, verschiebst oder löschst, und „Endgültig löschen“ im Papierkorb von E-Mail funktioniert wieder.',
      'Nachrichten: Chats lassen sich löschen oder ausblenden, und ein Link oder eine Benachrichtigung öffnet sofort die Unterhaltung. Das Nachrichtenfeld sieht aus wie das im Assistenten; Formatierung und Anhänge haben eigene Menüs.',
      'Deals haben einen nächsten Schritt. Deals und Kontakte zeigen in Worten und Farbe, was überfällig oder heute fällig ist oder keinen nächsten Schritt hat, und Phasen sind farbige Beschriftungen in Listen, Boards und auf den Seiten.',
      'Drive schlägt schon beim Tippen Dateien und Ordner vor, auch bei Tippfehlern. In Drive lässt sich nichts mehr endgültig löschen: Dateien bleiben im Papierkorb, bis du sie wiederherstellst.',
      'Der Kalender zeigt eine Linie für die aktuelle Uhrzeit, und auf dem Handy zeigt die Woche alle Tage auf einmal.',
      'Das Dashboard erscheint in einem Stück und springt beim Laden nicht mehr. Erinnerungen, Drive und die Listen von Personen, Firmen und Deals lassen sich auf dem Handy leichter bedienen, und die Hilfe-Sprechblase verdeckt den Senden-Knopf nicht mehr.',
      'Wer Anrufe öffnet, hat verpasste Anrufe damit gesehen.',
      'Wenn eigenEnterprise eure Firma hostet, sehen Inhaber und Admins in den Einstellungen genau, was euer Server an eigenEnterprise Cloud meldet: Zahlen und technischen Zustand, nie Inhalte oder Namen von Personen. Neu gezählt werden Anmeldungen, aktive Tage und Serverfehler.',
    ],
  }),
  entry({
    version: '0.6.24',
    date: '2026-12-26',
    en: [
      'The support chat always answers in the language of your page. Before, a short “hi” on a German page was answered in English. When a visitor switches the language of your website, the next answer follows.',
      'The chat on your website is black and white unless you choose a colour for it in the Support settings; it is no longer green.',
      'With a dark appearance, the link for leaving an email address in the chat is easier to read.',
    ],
    de: [
      'Der Support-Chat antwortet immer in der Sprache deiner Seite. Bisher kam auf ein kurzes „hi“ auf einer deutschen Seite eine englische Antwort. Wechselt ein Besucher die Sprache deiner Website, folgt die nächste Antwort.',
      'Der Chat auf deiner Website ist schwarz-weiß, solange du in den Support-Einstellungen keine Farbe wählst; er ist nicht mehr grün.',
      'Bei dunkler Darstellung ist der Link zum Hinterlassen einer E-Mail-Adresse im Chat besser lesbar.',
    ],
  }),
  entry({
    version: '0.6.23',
    date: '2026-12-25',
    en: [
      'Support updates by itself: a new message appears the moment it is sent, without reloading the page. Your reply reaches the visitor just as fast, and what you are typing stays.',
      'The bell updates at once when something arrives, and in all your open tabs when you read it.',
      'The support chat now writes every answer itself from what your company publishes, in a natural conversation, instead of sending prepared sentences. What it does not know it says, and offers to follow up by email.',
      'The chat on your website has the new speech bubble and speaks the language of your page: German on German pages, otherwise English, also when a visitor switches the language. A greeting you wrote yourself stays as you wrote it.',
    ],
    de: [
      'Support aktualisiert sich von selbst: Eine neue Nachricht erscheint, sobald sie gesendet wird, ohne die Seite neu zu laden. Deine Antwort ist genauso schnell beim Besucher, und was du gerade tippst, bleibt stehen.',
      'Die Glocke aktualisiert sich sofort, wenn etwas ankommt, und in allen offenen Tabs, wenn du es liest.',
      'Der Support-Chat schreibt jede Antwort jetzt selbst aus dem, was deine Firma veröffentlicht, in einem natürlichen Gespräch statt mit vorbereiteten Sätzen. Was er nicht weiß, sagt er und bietet eine Antwort per E-Mail an.',
      'Der Chat auf deiner Website hat die neue Sprechblase und spricht die Sprache deiner Seite: Deutsch auf deutschen Seiten, sonst Englisch, auch wenn ein Besucher die Sprache wechselt. Eine selbst geschriebene Begrüßung bleibt, wie du sie geschrieben hast.',
    ],
  }),
  entry({
    version: '0.6.22',
    date: '2026-12-24',
    en: [
      'Opening the module store for the first time no longer breaks the connection to eigenEnterprise. On some servers the store then stayed closed, and wishes were no longer sent.',
    ],
    de: [
      'Das erste Öffnen des Modul-Stores unterbricht nicht mehr die Verbindung zu eigenEnterprise. Auf manchen Servern blieb der Store danach geschlossen, und Wünsche wurden nicht mehr gesendet.',
    ],
  }),
  entry({
    version: '0.6.21',
    date: '2026-12-24',
    en: [
      'Settings → Modules now has a store: look through the modules other companies have added and install one with a click. Before it installs, you see what the module may do.',
      'You can add your own module to the store, as a file or one that is already on your server. The makers of eigenEnterprise check every version before others see it, and the code becomes public.',
      'What was called plugins is now called modules, and a new version of a single module can be installed right on that page.',
      'The separate page for your own modules is gone. Everything it did is now under Installed, on the card of each module.',
    ],
    de: [
      'Unter Einstellungen → Module gibt es jetzt einen Store: Seht euch an, welche Module andere Firmen hinzugefügt haben, und installiert eines mit einem Klick. Vor dem Installieren seht ihr, was das Modul darf.',
      'Ihr könnt euer eigenes Modul in den Store stellen, als Datei oder eines, das schon auf eurem Server ist. Die Macher von eigenEnterprise prüfen jede Version, bevor andere sie sehen, und der Code wird öffentlich.',
      'Was bisher Plugins hieß, heißt jetzt Module, und eine neue Version eines einzelnen Moduls lässt sich direkt auf dieser Seite installieren.',
      'Die eigene Seite für eure selbst gebauten Module gibt es nicht mehr. Alles davon steht jetzt unter Installiert, auf der Karte des jeweiligen Moduls.',
    ],
  }),
  entry({
    version: '0.6.20',
    date: '2026-12-23',
    en: [
      'The support chat answers a hello or a thank-you. Before, a short "hi" could be taken for spam, and the chat then answered "This chat is not available right now" for a day.',
      'A support chat on your website now closes only after a second spam message; the first one gets a note on what the chat is for. Customers writing from inside eigenEnterprise are never shut out.',
      'The speech bubble for help from eigenEnterprise is a little bigger.',
    ],
    de: [
      'Der Support-Chat antwortet auf ein Hallo oder ein Danke. Bisher konnte ein kurzes „hi“ als Spam gelten, und der Chat antwortete dann einen Tag lang nur noch „Dieser Chat ist gerade nicht verfügbar“.',
      'Ein Support-Chat auf eurer Website schließt sich jetzt erst nach der zweiten Spam-Nachricht; bei der ersten sagt er, wofür er da ist. Kunden, die aus eigenEnterprise heraus schreiben, werden nie ausgesperrt.',
      'Die Sprechblase für Hilfe von eigenEnterprise ist etwas größer.',
    ],
  }),
  entry({
    version: '0.6.19',
    date: '2026-12-23',
    en: [
      'If eigenEnterprise hosts your company, the bell and Settings → Updates now tell you when a new version is coming and roughly when. It installs by itself, you don\'t have to do anything.',
      'If you run your own server, you now get a notice when a new version is out. You install it in Settings → Updates, as before.',
      'Notices about new versions are shown in full in the bell instead of being cut off.',
    ],
    de: [
      'Wenn eigenEnterprise eure Firma hostet, sagen dir die Glocke und Einstellungen → Updates jetzt, wann ungefähr eine neue Version kommt. Sie installiert sich von selbst, du musst nichts tun.',
      'Wenn ihr einen eigenen Server betreibt, bekommt ihr jetzt Bescheid, sobald eine neue Version da ist. Installiert wird sie wie bisher unter Einstellungen → Updates.',
      'Hinweise auf neue Versionen stehen vollständig in der Glocke und werden nicht mehr abgeschnitten.',
    ],
  }),
  entry({
    version: '0.6.18',
    date: '2026-12-23',
    en: [
      'The brain and the chat are one: ask in the top bar or in an empty chat and a new conversation starts, reply and it goes on. Both fields also file notes, tasks and reminders, find pages and people, and take files. On phones a tap on the brain field opens the whole chat; the separate Chat button is gone.',
      'The chat has a new message field: your text on top, one row of buttons under it. Reading replies aloud, Compact and today\'s AI use sit behind the options button. Messages are easier to tell apart, and on a phone or in a narrow window the page behind the chat is blurred.',
      'Email is tidier: it opens straight into your mail, without tabs. The Email Studio is a place of its own (button at the top right) with a sidebar like Settings; Contacts moved there, and Mailboxes and Reputation are in the email settings. For admins the Studio opens on Marketing.',
      'Support answers chats from your knowledge again, and a guide takes you through adding the chat to your website. Pick the knowledge folder by browsing Drive.',
      'Support tells you in the app when a chat needs you, and emails you if nobody answers.',
      'The support chat has a new look: the bubble turns into the chat, which now looks like the app\'s own, and you can drag it anywhere. On phones, help from eigenEnterprise is a row in the menu.',
      'Calendar\'s day and week scroll with the page, with the day names pinned at the top. They now start at midnight instead of 07:00.',
      'On phones, Settings has a drop-down that names the open section, and the top bar uses the full width.',
      'Removed: Support no longer offers booking links in a chat. Booking pages in Calendar stay as they are.',
      'Fixed: the chat no longer hangs for minutes after an update or restart, CRM and Business ledger do their background work again, and Review on the dashboard opens the right conversation.',
    ],
    de: [
      'Firmengehirn und Chat sind eins: Eine Frage in der oberen Leiste oder in einem leeren Chat beginnt eine neue Unterhaltung, eine Antwort führt sie fort. Beide Felder legen auch Notizen, Aufgaben und Erinnerungen ab, finden Seiten und Personen und nehmen Dateien an. Auf dem Handy öffnet ein Tipp auf das Feld den ganzen Chat; der eigene Chat-Knopf entfällt.',
      'Der Chat hat ein neues Eingabefeld: oben dein Text, darunter eine Reihe Knöpfe. Antworten vorlesen, Verdichten und die heutige KI-Nutzung stecken hinter dem Optionen-Knopf. Nachrichten lassen sich besser auseinanderhalten, und auf dem Handy oder in einem schmalen Fenster ist die Seite hinter dem Chat unscharf.',
      'E-Mail ist aufgeräumter: Es öffnet direkt deine Post, ohne Reiter. Das Email Studio ist ein eigener Ort (Knopf oben rechts) mit einer Seitenleiste wie in den Einstellungen; die Kontakte sind dorthin umgezogen, Postfächer und Reputation stehen in den E-Mail-Einstellungen. Für Admins öffnet das Studio mit Marketing.',
      'Support beantwortet Chats wieder aus eurem Wissen, und eine Anleitung führt durch das Einbauen des Chats auf eurer Website. Den Wissensordner wählst du beim Blättern in Drive aus.',
      'Support sagt dir in der App Bescheid, wenn ein Chat dich braucht, und schreibt dir eine E-Mail, wenn niemand antwortet.',
      'Der Support-Chat sieht neu aus: Die Sprechblase wird zum Chat, der jetzt wie der Chat der App aussieht, und lässt sich überallhin ziehen. Auf dem Handy ist die Hilfe von eigenEnterprise eine Zeile im Menü.',
      'Tag und Woche im Kalender scrollen mit der Seite, die Wochentage bleiben oben stehen. Sie beginnen jetzt um Mitternacht statt um 07:00 Uhr.',
      'Auf dem Handy haben die Einstellungen eine Auswahlliste, die den offenen Bereich nennt, und die obere Leiste nutzt die ganze Breite.',
      'Entfernt: Support bietet im Chat keine Buchungslinks mehr an. Die Buchungsseiten im Kalender bleiben, wie sie sind.',
      'Behoben: Der Chat hängt nach einem Update oder Neustart nicht mehr minutenlang, CRM und Geschäftsbuch erledigen ihre Hintergrundarbeit wieder, und Ansehen auf der Startseite öffnet die richtige Unterhaltung.',
    ],
  }),
  entry({
    version: '0.6.17',
    date: '2026-12-22',
    en: [
      'Business ledger is its own entry in the sidebar and now does invoices (Pro, owner and admins): write them with gap-free numbers and the e-invoice built in, read received ones, note payments and export the year. The archive moved in with it.',
      'Every field in the app and in every module has one look: a soft raised card, the app\'s own drop-down menu, and a date picker where you can also describe a date in your own words, typed or spoken.',
      'Brand › Style shows the style in use, with Adapt and Get a new one. It dresses your material, posts and emails and no longer changes the look of the app; the style gallery and the design system page are gone.',
      'The app fits phones and tablets better: dialogs keep a margin with Save at the bottom, the top bar shows icons where room is short, pages no longer slide sideways, and Calendar keeps its view and filters behind one Filter button.',
      'Your own AI key works with any provider and any model: pick one for chat, decisions, search, listening and speaking, or type its name. Our own AI service no longer uses a provider from the US.',
      'Blocked notifications are mentioned in the bell instead of a bar on every page, and the "?" next to page titles is gone.',
      'Module pages load faster and always match the app\'s look.',
      'Removed: signing in with GitHub Copilot as the AI provider.',
      'Fixed: Support\'s chat list fills the height again, editing a brand style draft works again, and the CRM sees again which contact fields changed since the last sync.',
    ],
    de: [
      'Das Geschäftsbuch ist ein eigener Eintrag in der Seitenleiste und kann jetzt Rechnungen (Pro, Inhaber und Admins): mit lückenlosen Nummern und eingebauter E-Rechnung schreiben, erhaltene einlesen, Zahlungen vermerken und das Jahr exportieren. Das Archiv ist mit umgezogen.',
      'Jedes Feld in der App und in jedem Modul sieht gleich aus: eine sanft erhabene Karte, das eigene Auswahlmenü der App und eine Datumsauswahl, in der du ein Datum auch in eigenen Worten beschreiben kannst, getippt oder gesprochen.',
      'Marke › Stil zeigt den verwendeten Stil, mit Anpassen und Neuen holen. Er kleidet dein Material, deine Beiträge und E-Mails und ändert das Aussehen der App nicht mehr; die Stilgalerie und die Seite zum Designsystem gibt es nicht mehr.',
      'Die App passt besser auf Handys und Tablets: Dialoge behalten einen Rand und haben Speichern unten, die obere Leiste zeigt Symbole, wo wenig Platz ist, Seiten verrutschen nicht mehr seitlich, und der Kalender hat Ansicht und Filter hinter einer Filter-Schaltfläche.',
      'Dein eigener KI-Schlüssel funktioniert mit jedem Anbieter und jedem Modell: Wähle je eines für Chat, Entscheidungen, Suche, Zuhören und Sprechen, oder tippe den Namen ein. Unser eigener KI-Dienst nutzt keinen Anbieter aus den USA mehr.',
      'Auf blockierte Benachrichtigungen weist die Glocke hin statt einer Leiste auf jeder Seite, und das „?“ neben den Seitentiteln ist weg.',
      'Modulseiten laden schneller und passen immer zum Aussehen der App.',
      'Entfernt: die Anmeldung mit GitHub Copilot als KI-Anbieter.',
      'Behoben: Die Chatliste im Support füllt wieder die Höhe, das Bearbeiten eines Marken-Stil-Entwurfs funktioniert wieder, und das CRM erkennt wieder, welche Kontaktfelder sich seit dem letzten Abgleich geändert haben.',
    ],
  }),
  entry({
    version: '0.6.16',
    date: '2026-12-22',
    en: [
      'Tab labels sit in the middle of their tabs again, in the app and in every module.',
    ],
    de: [
      'Die Beschriftungen der Tabs stehen wieder mittig in ihren Tabs, in der App und in jedem Modul.',
    ],
  }),
  entry({
    version: '0.6.15',
    date: '2026-12-21',
    en: [
      'Business ledger (Pro): an archive for business documents that keeps each kind as long as the law requires, with versions, corrections, holds and a full check that nothing was changed.',
      'Live cursors: see where colleagues are pointing on the page you share, and AI co-workers show where they are working.',
      'Projects: drag cards to arrange a column the way you like it (your view only, the Roadmap included), and owners and admins can tidy up a colleague\'s shared project.',
      'One consistent look across the app and every module: slightly rounded buttons in two sizes, one tab style, one search field, and the weekday picker in Reminders matches the calendar\'s.',
      'Moving between a module\'s pages keeps its header and tabs in place instead of rebuilding the page; Drive\'s folder list and Support\'s chat list stay put while the content scrolls.',
      'Dashboard tiles and page titles carry the blue icons, Needs-you steps line up, the sidebar\'s count stays readable on the current row, the profile menu floats on glass, and the Make a wish glow is smaller.',
      'A connected account whose access was withdrawn now offers to connect again instead of showing an error.',
    ],
    de: [
      'Geschäftsbuch (Pro): ein Archiv für Geschäftsunterlagen, das jede Art so lange aufbewahrt, wie das Gesetz es verlangt, mit Versionen, Korrekturen, Sperren und einer vollständigen Prüfung, dass nichts verändert wurde.',
      'Live-Cursor: Sieh, wohin Kolleginnen und Kollegen auf der gemeinsamen Seite zeigen, und KI-Mitarbeitende zeigen, wo sie gerade arbeiten.',
      'Projekte: Karten per Ziehen in einer Spalte so anordnen, wie du es magst (nur deine Ansicht, die Roadmap eingeschlossen), und Inhaber und Admins können das geteilte Projekt einer Kollegin oder eines Kollegen aufräumen.',
      'Ein einheitlicher Look in der ganzen App und jedem Modul: leicht abgerundete Schaltflächen in zwei Größen, ein Tab-Stil, ein Suchfeld, und die Wochentagsauswahl bei Erinnerungen passt zu der im Kalender.',
      'Beim Wechsel zwischen den Seiten eines Moduls bleiben Kopfzeile und Tabs stehen, statt dass die Seite neu aufgebaut wird; die Ordnerliste in Drive und die Chatliste im Support bleiben stehen, während der Inhalt scrollt.',
      'Dashboard-Kacheln und Seitentitel tragen die blauen Symbole, die Schritte unter „Wartet auf dich“ stehen bündig, die Zahl in der Seitenleiste bleibt in der aktuellen Zeile lesbar, das Profilmenü liegt auf Glas, und der Schein von „Wunsch äußern“ ist kleiner.',
      'Ein verbundenes Konto, dessen Zugriff entzogen wurde, bietet jetzt an, es neu zu verbinden, statt einen Fehler zu zeigen.',
    ],
  }),
  entry({
    version: '0.6.14',
    date: '2026-12-21',
    en: [
      'Menus, pickers and drop-downs float on frosted glass, and the hand-built menus are now the standard ones.',
      'Tabs everywhere are one pill track with a sliding white pill.',
      'Pages remember how you left them: Projects, a project, Tasks, Drive, the Contacts pipeline, Make a wish, Brand › Social and Search Console keep their view, filter and sort in this browser.',
      'Chat: a "Jump to end" button slides you to the newest message; a step the assistant retried no longer breaks the conversation; the AI usage pill shows today\'s top products, and Settings → AI usage gains a call log.',
      'Sideways scrolling no longer opens or closes the sidebars; the Make a wish button has a new mark and a bigger glow; the calendar settings title lines up with the icons.',
    ],
    de: [
      'Menüs, Auswahlen und Aufklapplisten liegen auf mattem Glas, und die selbstgebauten Menüs sind jetzt die Standard-Menüs.',
      'Tabs sind überall eine Pillen-Leiste mit einer gleitenden weißen Pille.',
      'Seiten merken sich, wie du sie verlassen hast: Projekte, ein Projekt, Aufgaben, Drive, die Kontakt-Pipeline, Wunsch äußern, Marke › Social und Search Console behalten Ansicht, Filter und Sortierung in diesem Browser.',
      'Chat: Eine Schaltfläche „Zum Ende springen“ gleitet zur neuesten Nachricht; ein Schritt, den der Assistent wiederholt hat, bricht die Unterhaltung nicht mehr; die KI-Nutzungs-Pille zeigt die heutigen Top-Produkte, und Einstellungen → KI-Nutzung bekommt ein Aufrufprotokoll.',
      'Seitliches Scrollen öffnet oder schließt die Seitenleisten nicht mehr; die Schaltfläche „Wunsch äußern“ hat ein neues Zeichen und einen größeren Schein; der Titel der Kalender-Einstellungen steht bündig mit den Symbolen.',
    ],
  }),
  entry({
    version: '0.6.13',
    date: '2026-12-21',
    en: [
      'Switching pages is calm again: no loading box over the page, pages load their look before they show, and the dashboard comes back at once with what it showed before.',
      'Dashboard: the quick question sits straight in its section with a small yellow mark, figures use the normal font at a smaller size, patterns lose the blue background, sections fill the full width instead of leaving empty columns, and a recent call shows who took part, when, and one sentence on what it was about.',
      'Chat: History opens conversations right in the chat panel; when an answer pauses at its limit, a Continue button picks it up; a connection that breaks off says so instead of showing "Stopped."',
      'Make a wish: long wishes are shared again (they are condensed for the makers instead of failing).',
    ],
    de: [
      'Seitenwechsel sind wieder ruhig: kein Ladefeld über der Seite, Seiten laden ihr Aussehen, bevor sie erscheinen, und das Dashboard ist beim Zurückkehren sofort mit dem bisherigen Stand da.',
      'Dashboard: Die schnelle Frage steht direkt in ihrem Abschnitt mit einer kleinen gelben Marke, Zahlen in der normalen Schrift und kleiner, Muster ohne blauen Hintergrund, Abschnitte füllen die volle Breite statt leere Spalten zu lassen, und ein kürzlicher Anruf zeigt, wer dabei war, wann, und einen Satz dazu, worum es ging.',
      'Chat: Der Verlauf öffnet Unterhaltungen direkt im Chat-Panel; pausiert eine Antwort an ihrer Grenze, macht eine Schaltfläche „Weiter“ dort weiter; eine abgebrochene Verbindung wird als solche gemeldet statt mit „Gestoppt.“',
      'Wunsch äußern: Lange Wünsche werden wieder geteilt (sie werden für die Macher verdichtet, statt zu scheitern).',
    ],
  }),
  entry({
    version: '0.6.12',
    date: '2026-12-20',
    en: [
      'A calmer look everywhere: every page opens with its icon and title in the same spot, buttons come in two sizes with a soft lit surface, tabs are one pill style, and section headings lose their side lines.',
      'Sidebar: unread messages, emails, missed calls and calendar invitations show as small counts; parts that are switched off sit together under "Not active"; your picture, status and preferences open from one button at the bottom. A switched-off part now opens inside the app and tells you how to turn it on.',
      'Dashboard: calm tiles, a greeting that sums up your day, "Needs you" items as cards, and the quick question from the company brain in the same yellow frame as "Ask the company brain".',
      'Ask the company brain glows yellow and opens in a soft spotlight; Chat sits top right next to the bell, and Menu opens and closes the sidebar.',
      'Projects: a new board with Someday / Active / Done, a list view, a team strip, and a Tasks tab.',
      'Calendar: one clean toolbar, the calendar at full width, settings behind the gear, and colleagues\' availability beside it only while you pick someone. Calls: transcription info in a small popover.',
      'Settings has its own section list; pages rearrange themselves when the chat panel is open instead of squeezing; dialogs open with a gentle blur.',
    ],
    de: [
      'Ruhigeres Aussehen überall: Jede Seite beginnt mit Symbol und Titel an derselben Stelle, Schaltflächen gibt es in zwei Größen mit weicher Lichtkante, Reiter haben einen Pillen-Stil, Abschnittsüberschriften verlieren ihre Seitenlinien.',
      'Seitenleiste: Ungelesene Nachrichten, E-Mails, verpasste Anrufe und Kalendereinladungen erscheinen als kleine Zahlen; ausgeschaltete Bereiche stehen gesammelt unter „Nicht aktiv“; Bild, Status und Einstellungen öffnen sich über eine Schaltfläche unten. Ein ausgeschalteter Bereich öffnet sich jetzt in der App und sagt, wie man ihn einschaltet.',
      'Dashboard: ruhige Kacheln, eine Begrüßung, die den Tag zusammenfasst, „Braucht dich“-Einträge als Karten, und die schnelle Frage des Firmengehirns im selben gelben Rahmen wie „Frag das Firmengehirn“.',
      '„Frag das Firmengehirn“ leuchtet gelb und öffnet sich in einem weichen Spotlight; Chat sitzt oben rechts neben der Glocke, und Menü blendet die Seitenleiste ein und aus.',
      'Projekte: ein neues Board mit Irgendwann / Aktiv / Erledigt, eine Listenansicht, eine Team-Leiste und ein Reiter Aufgaben.',
      'Kalender: eine aufgeräumte Werkzeugleiste, der Kalender in voller Breite, Einstellungen hinter dem Zahnrad, und die Verfügbarkeit von Kolleginnen und Kollegen daneben nur, solange du jemanden auswählst. Anrufe: Transkriptions-Infos in einem kleinen Popover.',
      'Die Einstellungen haben ihre eigene Abschnittsliste; Seiten ordnen sich bei offenem Chat-Panel neu an, statt sich zu quetschen; Dialoge öffnen sich mit sanfter Unschärfe.',
    ],
  }),
  entry({
    version: '0.6.11',
    date: '2026-12-19',
    en: [
      'Calls: no more echo when noise cancellation is off, clearer voice (higher bitrate, no hiss between words), and the call comes back after a phone call interrupts it.',
      'Calls: "Add people" rings colleagues into a running call with one click; admins can mute someone and switch noise suppression off for everyone; links in the call chat are clickable.',
      'Email: a conversation reads like webmail — the newest mail open on top, earlier mails folded to one line, easier on phones.',
      'The daily recap tells you where the main projects stand and what is being worked on, from chats, calls and documents, instead of listing changed files.',
      'Chat: the AI usage pill opens a breakdown of today\'s use; the edge next to the assistant has a visible handle, and a double-click splits the screen in the middle.',
      'Calendar: the "recurring event" options can be changed when editing. Brand › Social: a post\'s file can be replaced with a PDF.',
      'Tool search no longer fails with an HTTP 400.',
    ],
    de: [
      'Anrufe: kein Echo mehr bei ausgeschalteter Rauschunterdrückung, klarere Stimme (höhere Bitrate, kein Rauschen zwischen Wörtern), und nach einem unterbrechenden Telefonanruf läuft der Anruf weiter.',
      'Anrufe: „Personen hinzufügen“ klingelt Kolleginnen und Kollegen mit einem Klick in einen laufenden Anruf; Admins können jemanden stummschalten und die Rauschunterdrückung für alle ausschalten; Links im Anruf-Chat sind klickbar.',
      'E-Mail: Eine Unterhaltung liest sich wie im Webmail — die neueste Mail offen oben, frühere auf eine Zeile eingeklappt, besser auf dem Handy.',
      'Der tägliche Rückblick sagt, wo die wichtigsten Projekte stehen und woran gearbeitet wird, aus Chats, Anrufen und Dokumenten, statt geänderte Dateien aufzulisten.',
      'Chat: Die KI-Nutzungs-Pille öffnet eine Aufschlüsselung der heutigen Nutzung; der Rand neben dem Assistenten hat einen sichtbaren Griff, ein Doppelklick teilt den Bildschirm in der Mitte.',
      'Kalender: Die Optionen für wiederkehrende Termine lassen sich beim Bearbeiten ändern. Marke › Social: Die Datei eines Beitrags lässt sich durch ein PDF ersetzen.',
      'Die Werkzeugsuche scheitert nicht mehr mit HTTP 400.',
    ],
  }),
  entry({
    version: '0.6.10',
    date: '2026-12-18',
    en: ['Make a wish: wishes written between 0.6.6 and 0.6.8 that never reached the makers are sent now.'],
    de: ['Wünsch dir was: Wünsche aus 0.6.6 bis 0.6.8, die nie bei den Machern ankamen, werden jetzt gesendet.'],
  }),
  entry({
    version: '0.6.9',
    date: '2026-12-18',
    en: [
      'Needs you on the overview: approve or reject a request right there, also one that came from outside a chat.',
      'The former makers\' hubs (wishes, product signals, modules, connect) now run on eigenEnterprise Cloud. This update switches them off on your server; their data stays. While one is still on, Settings → Modules shows it with a normal switch.',
    ],
    de: [
      'Wartet auf dich in der Übersicht: Genehmige oder lehne eine Anfrage direkt dort ab, auch eine, die nicht aus einem Chat kam.',
      'Die früheren Sammelstellen der Macher (Wünsche, Produktsignale, Module, Verbinden) laufen jetzt in eigenEnterprise Cloud. Dieses Update schaltet sie auf deinem Server aus; ihre Daten bleiben. Solange eine noch an ist, zeigt Einstellungen → Module sie mit einem normalen Schalter.',
    ],
  }),
  entry({
    version: '0.6.8',
    date: '2026-12-18',
    en: [
      'Make a wish: your wishes reach the makers again, and when they pick one up or ship it, your board shows it. Since 0.6.6 nothing was sent.',
    ],
    de: [
      'Wünsch dir was: Deine Wünsche kommen wieder bei den Machern an, und wenn sie einen aufgreifen oder ausliefern, zeigt dein Board das an. Seit 0.6.6 wurde nichts gesendet.',
    ],
  }),
  entry({
    version: '0.6.7',
    date: '2026-12-18',
    en: [
      'Assistant: you can type or speak while it is still working. What you send steers the reply in progress.',
      'Email: a reply the AI prepares now waits on its email as a suggested reply (use it or dismiss it) instead of filling your Drafts. Archiving, deleting or marking the email as spam removes it.',
      'Memory › What the brain knows: the questions and the patterns are laid out so neither is squeezed.',
      'The company language is now set under Settings › Company.',
      'Calendar: upcoming events stand out in black, past ones are greyed out.',
      'Calendar: an event that had a call shows the call\'s summary and transcript right in the event.',
    ],
    de: [
      'Assistent: Du kannst schreiben oder sprechen, während er noch arbeitet. Was du schickst, lenkt die laufende Antwort.',
      'E-Mail: Eine Antwort, die die KI vorbereitet, wartet jetzt als Antwortvorschlag an ihrer E-Mail (übernehmen oder verwerfen), statt deine Entwürfe zu füllen. Archivieren, Löschen oder als Spam markieren entfernt sie.',
      'Gedächtnis › Was das Gehirn weiß: Fragen und Muster sind so angeordnet, dass nichts gequetscht wird.',
      'Die Sprache der Firma stellst du jetzt unter Einstellungen › Firma ein.',
      'Kalender: Kommende Termine heben sich schwarz ab, vergangene sind ausgegraut.',
      'Kalender: Ein Termin mit Anruf zeigt die Zusammenfassung und das Transkript des Anrufs direkt im Termin.',
    ],
  }),
  entry({
    version: '0.6.6',
    date: '2026-12-18',
    en: [
      'Error messages, refusals and notices from every module now come in your language too: Drive, Calendar, Calls, Messages, Contacts, CRM, AI co-workers, Recap, SEO, Domains, Brand, Website, Make a wish, Support and the demo.',
      'Activity and Overview show what you and the assistant did in your own language.',
      'Questions the assistant asks you to decide, errors on sent mails, domain check problems and the reason a newsletter paused itself are shown in your language.',
      'Emails to guests outside the company (call and calendar invitations, replies) are written in the company\'s language.',
      'Traces stay on your own server: nothing is sent anywhere, and Settings › Company › Traces shows your company\'s own traces.',
      'Support: the chat in each hosted instance signs in with a pass from eigenEnterprise Cloud; sites no longer have a secret to copy.',
      'Make a wish: the makers\' answer (shipped, declined, a note) comes back to your board.',
    ],
    de: [
      'Fehlermeldungen, Ablehnungen und Hinweise aus allen Modulen kommen jetzt auch in deiner Sprache: Ablage, Kalender, Anrufe, Nachrichten, Kontakte, CRM, KI-Kollegen, Rückblick, SEO, Domains, Marke, Webseite, Wünsche, Support und die Demo.',
      'Aktivität und Übersicht zeigen in deiner Sprache, was du und der Assistent getan habt.',
      'Fragen, die der Assistent dir zur Entscheidung stellt, Fehler bei gesendeten Mails, Probleme bei der Domainprüfung und der Grund, warum ein Newsletter pausiert wurde, erscheinen in deiner Sprache.',
      'E-Mails an Gäste außerhalb der Firma (Einladungen zu Anrufen und Terminen, Antworten) sind in der Sprache der Firma geschrieben.',
      'Traces bleiben auf deinem eigenen Server: Nichts wird irgendwohin gesendet, und Einstellungen › Firma › Traces zeigt die eigenen Traces deiner Firma.',
      'Support: Der Chat in jeder gehosteten Instanz meldet sich mit einem Pass von eigenEnterprise Cloud an; Seiten haben kein Geheimnis mehr zum Kopieren.',
      'Wünsche: Die Antwort der Macher (ausgeliefert, abgelehnt, eine Notiz) kommt zurück auf dein Board.',
    ],
  }),
  entry({
    version: '0.6.5',
    date: '2026-12-17',
    en: [
      'The whole app now speaks German when you choose German: menus, buttons, hints, errors, notifications, emails and every module (Drive editors, Brand, Calls, Website, Domains, Messages and more).',
      'Notifications, sign-in codes and invitations arrive in each person\'s own language.',
      'What\'s new is written in English and German.',
      'Demo: visitors see the demo company in its language, and the demo company\'s content is in German on a German demo.',
      'After an upgrade, owners and admins get a note with what changed, and everyone sees it in the bell for two weeks.',
      'Make a wish now goes to the new eigenEnterprise board, and the makers see which company a wish came from.',
    ],
    de: [
      'Die ganze App spricht jetzt Deutsch, wenn du Deutsch wählst: Menüs, Schaltflächen, Hinweise, Fehlermeldungen, Benachrichtigungen, E-Mails und alle Module (Ablage-Editoren, Marke, Anrufe, Webseite, Domains, Nachrichten und mehr).',
      'Benachrichtigungen, Anmeldecodes und Einladungen kommen in der Sprache der jeweiligen Person an.',
      'Was ist neu gibt es auf Englisch und Deutsch.',
      'Demo: Besucher sehen die Demo-Firma in ihrer Sprache, und auf einer deutschen Demo sind auch die Inhalte der Demo-Firma deutsch.',
      'Nach einem Update bekommen Inhaber und Admins einen Hinweis, was sich geändert hat, und alle sehen es zwei Wochen lang in der Glocke.',
      'Wünsch dir was geht jetzt an das neue eigenEnterprise-Board, und die Macher sehen, aus welcher Firma ein Wunsch kommt.',
    ],
  }),
  entry({
    version: '0.6.4',
    date: '2026-12-17',
    en: [
      'All AI now runs in the EU: models that only run in the US are gone, and the "Sign in to OpenRouter" step was removed from onboarding.',
      'Calls: bold titles in summaries, the agenda countdown is shown to everyone, and the call moves to picture-in-picture when you switch tabs.',
      'Drive: a word count for documents, and image and PDF revisions can be compared side by side.',
      'Messages: pasted code keeps its indentation.',
      'Brand: social posts can carry links.',
      'Search Console: see how your keywords progress over time.',
      'Dashboard: the recap button now says what it does ("Write today\'s recap now").',
      'A microphone that will not open now says so clearly ("no microphone connected").',
      'The assistant shows a step it corrected itself as "Retried" instead of a red failure.',
      'Co-worker pictures can be uploaded from Safari.',
    ],
    de: [
      'Alle KI läuft jetzt in der EU: Modelle, die nur in den USA laufen, sind weg, und der Schritt „Bei OpenRouter anmelden“ ist aus der Einrichtung entfernt.',
      'Anrufe: fette Überschriften in Zusammenfassungen, der Countdown der Agenda ist für alle sichtbar, und der Anruf wechselt ins Bild-im-Bild, wenn du den Tab wechselst.',
      'Ablage: eine Wortzahl für Dokumente, und Versionen von Bildern und PDFs lassen sich nebeneinander vergleichen.',
      'Nachrichten: eingefügter Code behält seine Einrückung.',
      'Marke: Social-Media-Beiträge können Links enthalten.',
      'Search Console: sieh, wie sich deine Keywords über die Zeit entwickeln.',
      'Dashboard: der Knopf für den Rückblick sagt jetzt, was er tut („Heutigen Rückblick jetzt schreiben“).',
      'Ein Mikrofon, das sich nicht öffnen lässt, sagt das jetzt deutlich („kein Mikrofon angeschlossen“).',
      'Der Assistent zeigt einen Schritt, den er selbst korrigiert hat, als „Erneut versucht“ statt als roten Fehler.',
      'Bilder von KI-Kolleg:innen lassen sich jetzt auch aus Safari hochladen.',
    ],
  }),
]

/** -1, 0 or 1 for x.y.z versions; fails loud on anything else. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  if (pa.length !== 3 || pb.length !== 3 || [...pa, ...pb].some((n) => !Number.isInteger(n) || n < 0)) {
    throw new Error(`release versions must be x.y.z: "${a}", "${b}"`)
  }
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i]! > pb[i]! ? 1 : -1
  return 0
}

/**
 * The entries an upgrade from `from` to `to` brought, newest first: every release after `from`
 * up to and including `to` (only `to` when `from` is unknown). Versions without an entry (from
 * before this changelog) are simply not in it.
 */
export function changesBetween(from: string | null, to: string, log: readonly ChangelogEntry[] = CHANGELOG): ChangelogEntry[] {
  return log
    .filter((e) => compareVersions(e.version, to) <= 0 && (from === null ? e.version === to : compareVersions(e.version, from) > 0))
    .sort((a, b) => compareVersions(b.version, a.version))
}
