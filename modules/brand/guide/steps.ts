import { CORE_STEPS } from './content/core'
import { ex, l, type Step } from './model'

export * from './model'

/**
 * The brand process as data (plan/phase-brand-process.md §1–§3): Start, the framework's three
 * pillars (Brand Core, Brand Positioning, Brand Persona) with their nine parts, then Show and Use.
 * Brand Core follows the workbook page by page (content/core.ts). Positioning and Persona keep the
 * steps of the first version under their new pillars until they are rebuilt the same way.
 * Everything a person reads is here in English and German; what a person writes is stored under
 * the field ids, never under a translated label.
 */

const BETTER = {
  customer: ex(
    l('Owners of physio practices with 2–6 therapists and no front desk', 'Inhaber:innen von Physiopraxen mit 2–6 Therapeut:innen und ohne Empfang'),
    l('Couples who renovate an old house and want to stay in it', 'Paare, die ein altes Haus renovieren und darin bleiben wollen'),
    l('Owners over 60 whose children work in the firm', 'Inhaber:innen über 60, deren Kinder im Betrieb arbeiten'),
  ),
  difference: ex(
    l('It runs the calendar without anyone at the desk.', 'Der Kalender läuft, ohne dass jemand am Empfang sitzt.'),
    l('The person who measures is the person who builds and installs.', 'Wer misst, baut auch und baut ein.'),
    l('We talk to every family member alone before anyone sees a number.', 'Wir sprechen mit jedem Familienmitglied allein, bevor jemand eine Zahl sieht.'),
  ),
  personality: ex(
    l('The calm colleague who has already taken care of it.', 'Die ruhige Kollegin, die sich schon darum gekümmert hat.'),
    l('The neighbour who can build anything and talks little.', 'Der Nachbar, der alles bauen kann und wenig redet.'),
    l('The family friend everyone trusts with a secret.', 'Die Freundin der Familie, der alle ein Geheimnis anvertrauen.'),
  ),
  voice: ex(
    l('Short, calm sentences, like a good colleague at shift change.', 'Kurze, ruhige Sätze, wie eine gute Kollegin beim Schichtwechsel.'),
    l('Few words, all of them concrete. Wood, dates, prices.', 'Wenige Worte, alle konkret. Holz, Termine, Preise.'),
    l('Friendly and formal. Questions before advice.', 'Freundlich und per Sie. Erst fragen, dann raten.'),
  ),
}

const START: Step = {
  id: 'start',
  pillar: 'start',
  minutes: 3,
  title: l('Start', 'Start'),
  question: l('What do you already have?', 'Was habt ihr schon?'),
  help: l(
    'The steps are the same for every company. Your answer only changes how much of the work is already done.',
    'Die Schritte sind für jede Firma gleich. Eure Antwort ändert nur, wie viel davon schon getan ist.',
  ),
  why: l(
    'A brand is not a logo. It is what people expect of you before they meet you, and it is built from a few decisions: why you exist, who you are for, how you sound. This guideline walks you through those decisions in a fixed order, the same for every company. The look comes last, because it can only be judged against what the brand stands for.',
    'Eine Marke ist kein Logo. Sie ist das, was Leute von euch erwarten, bevor sie euch begegnen, und sie entsteht aus wenigen Entscheidungen: warum es euch gibt, für wen ihr da seid, wie ihr klingt. Dieser Leitfaden führt euch in fester Reihenfolge durch diese Entscheidungen, für jede Firma gleich. Das Aussehen kommt zuletzt, denn es lässt sich nur an dem messen, wofür die Marke steht.',
  ),
  think: [
    l('Who in the company should decide on the brand, and who should only help to write?', 'Wer in der Firma soll über die Marke entscheiden, und wer nur mitschreiben?'),
    l('What do you already have that people recognise: a name, a sign, a way of answering the phone?', 'Was habt ihr schon, das man wiedererkennt: einen Namen, ein Schild, eine Art, ans Telefon zu gehen?'),
    l('Which of the three example companies is closest to yours? Its examples will guide you on every page.', 'Welche der drei Beispielfirmen ist eurer am nächsten? Ihre Beispiele begleiten euch auf jeder Seite.'),
  ],
  needs: ['name', 'route', 'decider'],
  fields: [
    { id: 'name', label: l('Company name', 'Name der Firma'), hint: l('No name yet? Write a working title.', 'Noch kein Name? Schreibt einen Arbeitstitel.'), placeholder: l('the name customers know you by, or a working title', 'der Name, unter dem euch Kundschaft kennt, oder ein Arbeitstitel'), type: 'line' },
    {
      id: 'route',
      label: l('Your brand today', 'Eure Marke heute'),
      type: 'cards',
      options: [
        { id: 'new', label: l('Nothing yet', 'Noch nichts'), text: l('You start from scratch.', 'Ihr fangt bei null an.') },
        { id: 'grown', label: l('It grew over time', 'Über die Jahre gewachsen'), text: l('There is a name, a logo, some texts. No rules.', 'Name, Logo und ein paar Texte gibt es. Regeln nicht.') },
        { id: 'documented', label: l('We have a guideline', 'Es gibt einen Leitfaden'), text: l('You check it, fill the gaps and put it to use.', 'Ihr prüft ihn, schließt Lücken und wendet ihn an.') },
      ],
    },
    {
      id: 'kind',
      label: l('Show me examples from', 'Beispiele zeigen aus'),
      type: 'cards',
      options: [
        { id: 'software', label: l('Software', 'Software'), text: l('Booking software for physio practices', 'Terminsoftware für Physiopraxen') },
        { id: 'trade', label: l('A trade or shop', 'Handwerk oder Laden'), text: l('A joinery that builds kitchens', 'Eine Schreinerei, die Küchen baut') },
        { id: 'service', label: l('Services', 'Dienstleistung'), text: l('Advisers for handing over family firms', 'Beratung für die Übergabe von Familienbetrieben') },
      ],
    },
    {
      id: 'decider',
      label: l('Who decides?', 'Wer entscheidet?'),
      hint: l('One person. Others can help to write, but there is no vote.', 'Eine Person. Andere können mitschreiben, abgestimmt wird nicht.'),
      type: 'member',
    },
  ],
}

/** Brand Positioning, Brand Persona, Show and Use: the first version's steps until they are rebuilt (plan §9). */
const LATER_STEPS: Step[] = [
  {
    id: 'customers',
    pillar: 'positioning',
    part: 'audience',
    title: l('Customers', 'Kundschaft'),
    question: l('Who buys from us, and what is their problem?', 'Wer kauft bei uns, und was ist ihr Problem?'),
    help: l(
      'Think of one real person you have spoken to. Write down what they are, not their age or income.',
      'Denkt an einen echten Menschen, mit dem ihr gesprochen habt. Schreibt auf, was er macht, nicht Alter oder Einkommen.',
    ),
    needs: ['customer', 'problem'],
    good: l('We could name 20 people like this.', 'Wir könnten 20 solche Leute beim Namen nennen.'),
    fact: true,
    judge: {
      fields: ['customer', 'problem'],
      criterion: 'It names one narrow group of people you could go and find, and one concrete problem they have in everyday words. A broad market, or a problem that is only the absence of the product, is not good.',
    },
    weak: l('Small and medium businesses that need digitalisation', 'Kleine und mittlere Unternehmen mit Digitalisierungsbedarf'),
    better: BETTER.customer,
    fields: [
      { id: 'customer', label: l('Main customer', 'Wichtigste Kundschaft'), type: 'line', ex: BETTER.customer },
      {
        id: 'problem',
        label: l('Their problem, in their words', 'Ihr Problem, in ihren Worten'),
        hint: l('Finish the sentence "They…": lose, pay, wait, worry.', 'Beendet den Satz „Sie …“: verlieren, zahlen, warten, sorgen sich.'),
        type: 'line',
        ex: ex(
          l('lose their evenings to phone tag and no-shows', 'verlieren ihre Abende an Rückrufe und verpasste Termine'),
          l('have crooked walls that no standard kitchen fits', 'haben krumme Wände, an die keine Küche von der Stange passt'),
          l('put off the handover because every talk ends in a fight', 'schieben die Übergabe auf, weil jedes Gespräch im Streit endet'),
        ),
      },
    ],
  },
  {
    id: 'market',
    pillar: 'positioning',
    part: 'market',
    title: l('Market', 'Markt'),
    question: l('What else could they choose?', 'Was könnten sie stattdessen wählen?'),
    help: l(
      'Include what people really do instead: nothing, a spreadsheet, a friend who helps out.',
      'Nehmt auf, was Leute wirklich stattdessen tun: nichts, eine Tabelle, eine Bekannte, die aushilft.',
    ),
    needs: ['alternatives'],
    fields: [
      {
        id: 'alternatives',
        label: l('Alternatives', 'Alternativen'),
        type: 'rows',
        min: 3,
        max: 5,
        add: l('Add an alternative', 'Alternative hinzufügen'),
        columns: [
          {
            id: 'name',
            label: l('Alternative', 'Alternative'),
            ex: [
              ex(l('Paper calendar', 'Papierkalender'), l('Kitchen studio', 'Küchenstudio'), l('The tax adviser', 'Das Steuerbüro')),
              ex(l('Clinic software', 'Kliniksoftware'), l('Furniture chain', 'Möbelhaus'), l('A big consultancy', 'Eine große Beratung')),
              ex(l('Calendar app', 'Kalender-App'), l('Keep the old kitchen', 'Die alte Küche behalten'), l('Doing nothing', 'Nichts tun')),
            ],
          },
          {
            id: 'how',
            label: l('How it comes across', 'Wie sie wirkt'),
            ex: [
              ex(l('Familiar, costs nothing', 'Vertraut, kostet nichts'), l('Polished, pushy', 'Geschniegelt, aufdringlich'), l('Trusted, only about tax', 'Vertraut, nur Steuern')),
              ex(l('Powerful, complicated', 'Mächtig, kompliziert'), l('Cheap, quick', 'Billig, schnell'), l('Expensive, distant', 'Teuer, weit weg')),
              ex(l('Simple, not made for this', 'Einfach, nicht dafür gemacht'), l('Comfortable', 'Bequem'), l('Easy for now', 'Erst mal leicht')),
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'audience',
    pillar: 'positioning',
    part: 'audience',
    title: l('Audience', 'Zielgruppe'),
    question: l('Who is this for, and what do they get?', 'Für wen ist das, und was haben sie davon?'),
    help: l('You already described your customer and their problem. Add what is better for them afterwards.', 'Eure Kundschaft und ihr Problem habt ihr schon beschrieben. Ergänzt, was danach für sie besser ist.'),
    needs: ['audience'],
    after: ['customers'],
    today: 'audience',
    good: l("A customer who reads it says: that's me.", 'Wer zur Kundschaft gehört und das liest, sagt: Das bin ich.'),
    judge: {
      fields: ['audience'],
      criterion: 'It names the particular people, their problem and what is better for them afterwards, so that one of them would recognise themselves. Help for "companies" to be "more productive" is not good.',
    },
    suggest: { field: 'audience', task: 'the audience: two or three short sentences saying who it is for, what they struggle with and what is better for them afterwards' },
    weak: l('We help companies to be more productive', 'Wir helfen Unternehmen, produktiver zu werden'),
    better: ex(
      l('Owners of small physio practices without a front desk. They lose their evenings to phone tag. With us they go home on time.', 'Inhaber:innen kleiner Physiopraxen ohne Empfang. Sie verlieren ihre Abende an Rückrufe. Mit uns haben sie pünktlich Feierabend.'),
      l('Couples who renovate an old house. They have crooked walls that no standard kitchen fits. With us they get a kitchen that looks as if it was always there.', 'Paare, die ein altes Haus renovieren. Sie haben krumme Wände, an die keine Küche von der Stange passt. Mit uns haben sie eine Küche, die aussieht, als wäre sie schon immer da gewesen.'),
      l('Owners over 60 whose children work in the firm. They put off the handover. With us they have a date and a family that agrees on it.', 'Inhaber:innen über 60, deren Kinder im Betrieb arbeiten. Sie schieben die Übergabe auf. Mit uns haben sie einen Termin, hinter dem die Familie steht.'),
    ),
    fields: [
      {
        id: 'benefit',
        label: l('With us they…', 'Mit uns haben sie …'),
        type: 'line',
        ex: ex(
          l('go home on time', 'pünktlich Feierabend'),
          l('get a kitchen that looks as if it was always there', 'eine Küche, die aussieht, als wäre sie schon immer da gewesen'),
          l('have a date and a family that agrees on it', 'einen Termin, hinter dem die Familie steht'),
        ),
      },
      {
        id: 'audience',
        label: l('Our audience', 'Unsere Zielgruppe'),
        type: 'text',
        result: true,
        join: l('{customer}. They {problem}. With us they {benefit}.', '{customer}. Sie {problem}. Mit uns haben sie {benefit}.'),
      },
    ],
  },
  {
    id: 'difference',
    pillar: 'positioning',
    part: 'market',
    title: l('Difference', 'Unterschied'),
    question: l('What do they get only from us?', 'Was bekommen sie nur bei uns?'),
    help: l('First what every provider has to offer, then the one thing that sets you apart.', 'Erst, was alle anbieten müssen. Dann das eine, das euch unterscheidet.'),
    needs: ['difference'],
    after: ['market', 'audience'],
    today: 'difference',
    good: l('The closest alternative could not say it truthfully.', 'Die nächste Alternative könnte das nicht ehrlich behaupten.'),
    judge: {
      fields: ['difference'],
      criterion: 'One concrete thing the customer gets here that the listed alternatives could not truthfully claim. Better quality, service, experience or price without saying how is not good.',
    },
    suggest: { field: 'difference', task: 'the difference: one sentence naming the one thing customers get here that the listed alternatives could not truthfully claim; only from what the company wrote about itself' },
    weak: l('Better quality and better service', 'Bessere Qualität und besserer Service'),
    better: BETTER.difference,
    fields: [
      {
        id: 'expected',
        label: l('What everyone has to offer', 'Was alle anbieten müssen'),
        hint: l('Needed, but no reason to choose you.', 'Nötig, aber kein Grund, euch zu wählen.'),
        type: 'line',
        ex: ex(
          l('Online booking, reminders, data protection', 'Online-Termine, Erinnerungen, Datenschutz'),
          l('Good wood, clean work, a fair offer', 'Gutes Holz, saubere Arbeit, ein faires Angebot'),
          l('Legal and tax knowledge', 'Wissen zu Recht und Steuern'),
        ),
      },
      {
        id: 'map',
        label: l('Where is there room?', 'Wo ist Platz?'),
        hint: l('Name both axes by what your customer cares about, then drag each alternative to its place.', 'Benennt beide Achsen nach dem, was eurer Kundschaft wichtig ist, und zieht jede Alternative an ihren Platz.'),
        type: 'map',
      },
      { id: 'difference', label: l('Our difference', 'Unser Unterschied'), type: 'text', result: true, ex: BETTER.difference },
    ],
  },
  {
    id: 'proof',
    pillar: 'positioning',
    part: 'market',
    title: l('Proof', 'Beweis'),
    question: l('Why should anyone believe it?', 'Warum sollte man uns das glauben?'),
    help: l('Things that exist: numbers, work, people, guarantees. One is enough to start.', 'Dinge, die es gibt: Zahlen, Arbeiten, Menschen, Garantien. Einer reicht für den Anfang.'),
    needs: ['proof'],
    after: ['difference'],
    good: l('We can show each one to a stranger today.', 'Wir können jeden heute einer fremden Person zeigen.'),
    fact: true,
    judge: {
      fields: ['proof'],
      criterion: 'Each proof is a thing that exists and can be shown (a number, a piece of work, a person, a guarantee, a place) and it supports the difference. A claim about oneself is not a proof.',
    },
    weak: l('Many years of experience and satisfied customers', 'Viele Jahre Erfahrung und zufriedene Kundschaft'),
    better: ex(
      l('A practice that has worked without a front desk for a year.', 'Eine Praxis, die seit einem Jahr ohne Empfang arbeitet.'),
      l('Every kitchen since 1987 is on one wall, with the address.', 'Jede Küche seit 1987 hängt an einer Wand, mit Adresse.'),
      l('Nine of ten firms we guided are still in the family.', 'Neun von zehn Betrieben, die wir begleitet haben, sind noch in der Familie.'),
    ),
    fields: [
      {
        id: 'proof',
        label: l('Our proof', 'Unsere Beweise'),
        type: 'rows',
        min: 1,
        max: 3,
        add: l('Add proof', 'Beweis hinzufügen'),
        result: true,
        columns: [
          {
            id: 'text',
            label: l('Proof', 'Beweis'),
            ex: [
              ex(l('A practice that has worked without a front desk for a year', 'Eine Praxis, die seit einem Jahr ohne Empfang arbeitet'), l('Every kitchen since 1987 is on one wall', 'Jede Küche seit 1987 hängt an einer Wand'), l('Nine of ten firms are still in the family', 'Neun von zehn Betrieben sind noch in der Familie')),
              ex(l('A live calendar anyone can try', 'Ein echter Kalender zum Ausprobieren'), l('The workshop is open on Fridays', 'Freitags ist die Werkstatt offen'), l('Two partners handed over firms of their own', 'Zwei von uns haben selbst einen Betrieb übergeben')),
              ex(l('Cancel any month', 'Monatlich kündbar'), l('Free adjustments for life', 'Nachstellen ist für immer kostenlos'), l('A fixed price before we start', 'Ein fester Preis, bevor wir anfangen')),
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'personality',
    pillar: 'persona',
    part: 'personality',
    title: l('Personality', 'Charakter'),
    question: l('If we were a person, who would we be?', 'Wären wir ein Mensch, wer wären wir?'),
    help: l('Describe someone your customer would like to have around. The "but not" is the real rule.', 'Beschreibt jemanden, den eure Kundschaft gern um sich hätte. Das „aber nicht“ ist die eigentliche Regel.'),
    needs: ['personality'],
    after: ['audience', 'difference', 'values'],
    today: 'personality',
    good: l('It describes a person, not a company.', 'Es beschreibt einen Menschen, keine Firma.'),
    judge: {
      fields: ['personality'],
      criterion: 'It describes one recognisable person with a manner you could imagine meeting. A list of company adjectives (professional, innovative, customer-focused) is not good.',
    },
    suggest: { field: 'personality', task: 'the personality: one short phrase describing a recognisable person (a role and a manner) this company’s customers would like to have around' },
    weak: l('Professional, innovative and customer-focused', 'Professionell, innovativ und kundenorientiert'),
    better: BETTER.personality,
    fields: [
      { id: 'personality', label: l('We are like…', 'Wir sind wie …'), type: 'text', result: true, ex: BETTER.personality },
      {
        id: 'guardrails',
        label: l('We are this, but not that', 'Wir sind so, aber nicht so'),
        type: 'rows',
        min: 2,
        max: 3,
        add: l('Add a pair', 'Paar hinzufügen'),
        result: true,
        columns: [
          {
            id: 'x',
            label: l('We are…', 'Wir sind …'),
            ex: [ex(l('calm', 'ruhig'), l('direct', 'direkt'), l('discreet', 'diskret')), ex(l('plain', 'schlicht'), l('proud', 'stolz'), l('patient', 'geduldig')), ex(l('helpful', 'hilfsbereit'), l('down to earth', 'bodenständig'), l('experienced', 'erfahren'))],
          },
          {
            id: 'y',
            label: l('but not…', 'aber nicht …'),
            ex: [ex(l('sleepy', 'schläfrig'), l('rude', 'grob'), l('secretive', 'geheimniskrämerisch')), ex(l('cold', 'kalt'), l('arrogant', 'überheblich'), l('slow', 'langsam')), ex(l('chummy', 'kumpelhaft'), l('old-fashioned', 'altmodisch'), l('know-it-all', 'besserwisserisch'))],
          },
        ],
      },
    ],
  },
  {
    id: 'voice',
    pillar: 'persona',
    part: 'voice',
    title: l('Voice', 'Sprache'),
    question: l('How does this person talk?', 'Wie spricht dieser Mensch?'),
    help: l('Rewrite at least one real text. It shows more than any description.', 'Schreibt mindestens einen echten Text um. Das zeigt mehr als jede Beschreibung.'),
    needs: ['voice'],
    after: ['personality'],
    today: 'voice',
    good: l('Two of us would write nearly the same mail.', 'Zwei von uns würden fast die gleiche Mail schreiben.'),
    judge: {
      fields: ['voice'],
      criterion: 'It gives a writer something to follow: sentence length, kind of words, form of address, what comes first. "Professional yet approachable" gives them nothing.',
    },
    suggest: { field: 'voice', task: 'the voice: one or two short sentences a colleague could follow when writing a mail (sentence length, kind of words, what comes first), fitting the personality' },
    weak: l('Professional yet approachable', 'Professionell und trotzdem nahbar'),
    better: BETTER.voice,
    fields: [
      {
        id: 'scales',
        label: l('Where do we sit?', 'Wo stehen wir?'),
        type: 'scales',
        options: [
          { id: 'humour', a: l('Funny', 'Witzig'), b: l('Serious', 'Ernst') },
          { id: 'formality', a: l('Casual', 'Locker'), b: l('Formal', 'Förmlich') },
          { id: 'respect', a: l('Cheeky', 'Frech'), b: l('Respectful', 'Respektvoll') },
          { id: 'energy', a: l('Enthusiastic', 'Begeistert'), b: l('Matter-of-fact', 'Sachlich') },
        ],
      },
      { id: 'voice', label: l('Our voice', 'Unsere Sprache'), type: 'text', result: true, ex: BETTER.voice },
      { id: 'say', label: l('Words we use', 'Wörter, die wir benutzen'), type: 'line', ex: ex(l('practice, evening, done', 'Praxis, Feierabend, erledigt'), l('build, fit, repair', 'bauen, passen, reparieren'), l('family, handover, agreement', 'Familie, Übergabe, Einigung')) },
      { id: 'avoid', label: l('Words we avoid', 'Wörter, die wir meiden'), type: 'line', ex: ex(l('solution, seamless, users', 'Lösung, nahtlos, User'), l('dream kitchen, premium, unique', 'Traumküche, Premium, einzigartig'), l('exit, stakeholder, synergy', 'Exit, Stakeholder, Synergie')) },
      {
        id: 'rewrites',
        label: l('A real text, before and after', 'Ein echter Text, vorher und nachher'),
        type: 'rows',
        min: 1,
        max: 3,
        add: l('Add a text', 'Text hinzufügen'),
        result: true,
        columns: [
          {
            id: 'before',
            label: l('Before', 'Vorher'),
            ex: [
              ex(
                l('We regret to inform you that your payment could not be processed.', 'Leider müssen wir Ihnen mitteilen, dass Ihre Zahlung nicht verarbeitet werden konnte.'),
                l('Thank you for your valued enquiry.', 'Vielen Dank für Ihre geschätzte Anfrage.'),
                l('Please find attached our comprehensive service portfolio.', 'Anbei erhalten Sie unser umfassendes Leistungsportfolio.'),
              ),
            ],
          },
          {
            id: 'after',
            label: l('In our voice', 'In unserer Sprache'),
            ex: [
              ex(
                l('Your payment failed. Please update your card by Friday.', 'Die Zahlung hat nicht geklappt. Bitte hinterlegen Sie bis Freitag eine neue Karte.'),
                l('We can measure on Tuesday at 8. Does that work?', 'Wir könnten am Dienstag um 8 messen. Passt das?'),
                l('Before we send you anything: who else should be at the table?', 'Bevor wir Ihnen etwas schicken: Wer sollte noch mit am Tisch sitzen?'),
              ),
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'messages',
    pillar: 'persona',
    part: 'tagline',
    title: l('Messages', 'Botschaften'),
    question: l('What do we always say?', 'Was sagen wir immer?'),
    help: l('Write a few taglines, even ones you dislike. Cross out any a competitor could use.', 'Schreibt ein paar Slogans, auch solche, die euch nicht gefallen. Streicht alle, die auch die Konkurrenz nutzen könnte.'),
    needs: ['tagline', 'short'],
    after: ['difference', 'proof', 'voice'],
    today: 'tagline',
    good: l('The tagline still works without the logo.', 'Der Slogan funktioniert auch ohne Logo.'),
    judge: {
      fields: ['tagline'],
      criterion: 'A short tagline that expresses this company’s own difference or benefit and would still make sense without the logo beside it. It may be witty or plain. "Innovation for tomorrow" fits anyone and is not good.',
    },
    suggest: { field: 'candidates', column: 'text', task: 'a tagline: at most seven words, in the company’s voice, expressing its difference or what the customer gets; make the three clearly different (one tells people to do something, one says plainly what it is, one makes them stop)' },
    weak: l('Innovation for tomorrow', 'Innovation für morgen'),
    better: ex(l('Go home on time.', 'Pünktlich Feierabend.'), l('Built for your crooked walls.', 'Gebaut für krumme Wände.'), l('Talk first. Sign later.', 'Erst reden. Dann unterschreiben.')),
    fields: [
      {
        id: 'candidates',
        label: l('Ideas', 'Ideen'),
        type: 'rows',
        min: 3,
        max: 8,
        add: l('Add an idea', 'Idee hinzufügen'),
        columns: [
          {
            id: 'text',
            label: l('Tagline', 'Slogan'),
            ex: [
              ex(l('Go home on time.', 'Pünktlich Feierabend.'), l('Built for your crooked walls.', 'Gebaut für krumme Wände.'), l('Talk first. Sign later.', 'Erst reden. Dann unterschreiben.')),
              ex(l('Booking that runs itself.', 'Termine, die von selbst laufen.'), l('Kitchens for old houses.', 'Küchen für alte Häuser.'), l('Handovers for family firms.', 'Übergaben für Familienbetriebe.')),
              ex(l('Who answers your phone tonight?', 'Wer geht heute Abend ans Telefon?'), l('Is your house straight?', 'Ist Ihr Haus gerade?'), l('Does your daughter want the firm?', 'Will Ihre Tochter den Betrieb?')),
            ],
          },
        ],
      },
      { id: 'tagline', label: l('Our tagline', 'Unser Slogan'), hint: l('Pick one above, or write it here.', 'Wählt oben einen aus oder schreibt ihn hier.'), type: 'pick', from: 'candidates', column: 'text' },
      {
        id: 'short',
        label: l('Us in two sentences', 'Wir in zwei Sätzen'),
        hint: l('For your website, profiles and offers.', 'Für Website, Profile und Angebote.'),
        type: 'text',
        result: true,
        ex: ex(
          l('We make booking software for small physio practices. It fills, moves and confirms appointments, so nobody has to sit at the desk.', 'Wir machen Terminsoftware für kleine Physiopraxen. Sie vergibt, verschiebt und bestätigt Termine, damit niemand am Empfang sitzen muss.'),
          l('We build solid wood kitchens for old houses. The person who measures also builds and installs.', 'Wir bauen Massivholzküchen für alte Häuser. Wer misst, baut auch und baut ein.'),
          l('We guide family firms through the handover. We start with the people and end with the contract.', 'Wir begleiten Familienbetriebe bei der Übergabe. Wir fangen bei den Menschen an und hören beim Vertrag auf.'),
        ),
      },
    ],
  },
  {
    id: 'canvas',
    pillar: 'persona',
    title: l('Check', 'Prüfung'),
    question: l('Does it fit together, and do others get it?', 'Passt es zusammen, und verstehen es andere?'),
    help: l('Read the canvas aloud, as if to a new colleague. Click a box to change it.', 'Lest die Übersicht laut vor, wie für eine neue Kollegin. Klickt auf ein Feld, um es zu ändern.'),
    needs: [],
    after: ['purpose', 'vision', 'values', 'audience', 'difference', 'proof', 'personality', 'voice', 'messages'],
    check: 'canvas',
    fields: [
      {
        id: 'readers',
        label: l('What people from the audience said', 'Was Leute aus der Zielgruppe gesagt haben'),
        hint: l(
          'Let them read it as plain text. Nobody to ask yet? Go on; the guideline then says "not tested yet".',
          'Lasst sie es als reinen Text lesen. Noch niemand zum Fragen da? Macht weiter, im Leitfaden steht dann „noch nicht getestet“.',
        ),
        type: 'rows',
        min: 1,
        max: 5,
        add: l('Add a person', 'Person hinzufügen'),
        columns: [
          { id: 'who', label: l('Person', 'Person') },
          { id: 'for', label: l('Who is it for?', 'Für wen ist das?') },
          { id: 'different', label: l('What is different?', 'Was ist anders?') },
        ],
      },
    ],
  },
  {
    id: 'idea',
    pillar: 'show',
    title: l('Idea', 'Idee'),
    question: l('What one visual idea says who we are?', 'Welche eine Bildidee zeigt, wer wir sind?'),
    help: l(
      'Describe up to three directions in words before anyone draws. They should differ in the idea, not in the colour.',
      'Beschreibt bis zu drei Richtungen in Worten, bevor jemand zeichnet. Sie sollen sich in der Idee unterscheiden, nicht in der Farbe.',
    ),
    needs: ['idea'],
    after: ['canvas'],
    good: l('We can explain it with the canvas, not with taste.', 'Wir können sie mit der Übersicht begründen, nicht mit Geschmack.'),
    judge: {
      fields: ['idea'],
      criterion: 'One visual idea a designer could draw from (a thing, a scene, a principle of layout) that follows from the company’s personality or difference. Style words and colours (modern, clean, a fresh blue) are not an idea.',
    },
    suggest: { field: 'directions', column: 'text', task: 'a visual idea: a short name, a colon and what one would see; each a different thing, scene or layout principle that follows from the personality or the difference; no colours, no style words' },
    weak: l('Modern, clean, with a fresh blue', 'Modern, clean, mit einem frischen Blau'),
    better: ex(
      l('The empty desk: lots of free space, one small thing already done.', 'Der leere Empfang: viel freier Raum, eine Kleinigkeit ist schon erledigt.'),
      l('The crooked line: nothing is perfectly straight, everything fits.', 'Die krumme Linie: Nichts ist ganz gerade, alles passt.'),
      l('The table: every layout leaves a place for someone.', 'Der Tisch: In jedem Layout bleibt ein Platz frei.'),
    ),
    fields: [
      {
        id: 'refs',
        label: l('Examples you like', 'Beispiele, die euch gefallen'),
        hint: l('Pictures, signs, pages from any field. Say what each would do for your customer.', 'Bilder, Schilder, Seiten aus jedem Bereich. Sagt, was das für eure Kundschaft leisten würde.'),
        type: 'rows',
        min: 1,
        max: 5,
        add: l('Add an example', 'Beispiel hinzufügen'),
        columns: [
          { id: 'image', label: l('Picture', 'Bild'), type: 'image' },
          { id: 'why', label: l('What it does for our customer', 'Was es für unsere Kundschaft leistet') },
        ],
      },
      {
        id: 'directions',
        label: l('Directions', 'Richtungen'),
        type: 'rows',
        min: 3,
        max: 6,
        add: l('Add a direction', 'Richtung hinzufügen'),
        columns: [
          {
            id: 'text',
            label: l('Idea', 'Idee'),
            ex: [
              ex(l('The empty desk: lots of free space, one thing already done', 'Der leere Empfang: viel freier Raum, eins ist schon erledigt'), l('The crooked line: nothing is straight, everything fits', 'Die krumme Linie: Nichts ist gerade, alles passt'), l('The table: every layout leaves a place for someone', 'Der Tisch: In jedem Layout bleibt ein Platz frei')),
              ex(l('The evening: light that changes over the day', 'Der Abend: Licht, das sich über den Tag ändert'), l('The workbench: tools and traces of work', 'Die Werkbank: Werkzeug und Spuren der Arbeit'), l('Two generations: every picture has an older and a younger part', 'Zwei Generationen: Jedes Bild hat einen älteren und einen jüngeren Teil')),
              ex(l('The tick: one mark that closes every page', 'Der Haken: ein Zeichen, das jede Seite abschließt'), l('The grain: one piece of wood through everything', 'Die Maserung: ein Stück Holz zieht sich durch alles'), l('The letter: everything looks personally written', 'Der Brief: Alles sieht persönlich geschrieben aus')),
            ],
          },
        ],
      },
      { id: 'idea', label: l('Our idea', 'Unsere Idee'), hint: l('Pick one above, or write it here.', 'Wählt oben eine aus oder schreibt sie hier.'), type: 'pick', from: 'directions', column: 'text' },
    ],
  },
  {
    id: 'elements',
    pillar: 'show',
    title: l('Elements', 'Elemente'),
    question: l('Which elements carry the idea?', 'Welche Elemente tragen die Idee?'),
    help: l('Keep what customers already recognise. A few elements should be unmistakably yours; the rest stays quiet.', 'Behaltet, was man schon wiedererkennt. Ein paar Elemente sollen unverwechselbar sein, der Rest bleibt ruhig.'),
    needs: ['colours', 'typeHead'],
    after: ['idea'],
    good: l('Pictures and layout show the idea, not just any style.', 'Bilder und Layout zeigen die Idee, nicht irgendeinen Stil.'),
    judge: {
      fields: ['images', 'layout'],
      criterion: 'The described pictures and layout follow from the chosen visual idea and tell a designer what to do. "High-quality photos" or "clear structure" would fit anyone.',
    },
    fields: [
      { id: 'logo', label: l('Logo', 'Logo'), hint: l('No logo yet? Your name in the heading typeface is a good start.', 'Noch kein Logo? Euer Name in der Überschriftenschrift ist ein guter Anfang.'), type: 'image' },
      {
        id: 'colours',
        label: l('Colours', 'Farben'),
        hint: l('Give each colour a job. Without a job it is not needed.', 'Gebt jeder Farbe eine Aufgabe. Ohne Aufgabe braucht ihr sie nicht.'),
        type: 'rows',
        min: 2,
        max: 5,
        add: l('Add a colour', 'Farbe hinzufügen'),
        result: true,
        columns: [
          { id: 'hex', label: l('Colour', 'Farbe'), type: 'color' },
          {
            id: 'job',
            label: l('Its job', 'Ihre Aufgabe'),
            ex: [ex(l('Text and logo', 'Text und Logo'), l('Text and logo', 'Text und Logo'), l('Text and logo', 'Text und Logo')), ex(l('The one thing already done', 'Das eine, das schon erledigt ist'), l('The sign and the van', 'Das Schild und der Transporter'), l('The empty place', 'Der freie Platz'))],
          },
        ],
      },
      { id: 'typeHead', label: l('Typeface for headings', 'Schrift für Überschriften'), type: 'line', ex: ex(l('Söhne', 'Söhne'), l('Founders Grotesk', 'Founders Grotesk'), l('Lyon', 'Lyon')) },
      { id: 'typeBody', label: l('Typeface for text', 'Schrift für Text'), type: 'line', ex: ex(l('Söhne', 'Söhne'), l('Founders Grotesk', 'Founders Grotesk'), l('Lyon Text', 'Lyon Text')) },
      {
        id: 'images',
        label: l('Pictures', 'Bilder'),
        type: 'line',
        ex: ex(l('Practices after closing time, never stock patients', 'Praxen nach Feierabend, nie gestellte Patient:innen'), l('Real kitchens in use, daylight, with the mess', 'Echte Küchen in Benutzung, Tageslicht, mit Unordnung'), l('Hands and tables, no handshakes', 'Hände und Tische, kein Händeschütteln')),
      },
      {
        id: 'layout',
        label: l('Layout', 'Layout'),
        type: 'line',
        ex: ex(l('One message per page, two thirds stay empty', 'Eine Botschaft pro Seite, zwei Drittel bleiben leer'), l('Photos run over the edge, text sits low left', 'Fotos laufen über den Rand, Text steht unten links'), l('Wide margins, text like a letter', 'Breite Ränder, Text wie ein Brief')),
      },
      {
        id: 'ours',
        label: l('What is unmistakably ours?', 'Was ist unverwechselbar unseres?'),
        type: 'chips',
        max: 3,
        options: [
          { id: 'logo', label: l('Logo', 'Logo') },
          { id: 'colours', label: l('Colours', 'Farben') },
          { id: 'typeface', label: l('Typeface', 'Schrift') },
          { id: 'pictures', label: l('Pictures', 'Bilder') },
          { id: 'layout', label: l('Layout', 'Layout') },
        ],
      },
    ],
  },
  {
    id: 'rules',
    pillar: 'show',
    title: l('Rules', 'Regeln'),
    question: l('What always applies, and what never?', 'Was gilt immer, und was nie?'),
    help: l('Short rules that a new colleague can follow without asking.', 'Kurze Regeln, die eine neue Kollegin ohne Nachfragen befolgen kann.'),
    needs: ['rules'],
    after: ['elements'],
    good: l('A new colleague gets it right without asking.', 'Eine neue Kollegin macht es ohne Nachfragen richtig.'),
    judge: { fields: ['rules'], criterion: 'Each rule says what to do or not to do so plainly that two people would do the same. "Use the logo appropriately" is not a rule.' },
    weak: l('Use the logo appropriately', 'Das Logo angemessen verwenden'),
    better: ex(
      l('Always: one message per page. Never: the logo on a busy picture.', 'Immer: eine Botschaft pro Seite. Nie: das Logo auf einem unruhigen Bild.'),
      l('Always: the finished kitchen in its house. Never: pictures from a catalogue.', 'Immer: die fertige Küche in ihrem Haus. Nie: Bilder aus dem Katalog.'),
      l('Always: the name of the person who writes. Never: photos of handshakes.', 'Immer: der Name der Person, die schreibt. Nie: Fotos vom Händeschütteln.'),
    ),
    fields: [
      {
        id: 'rules',
        label: l('Our rules', 'Unsere Regeln'),
        type: 'rows',
        min: 2,
        max: 5,
        add: l('Add a rule', 'Regel hinzufügen'),
        result: true,
        columns: [
          {
            id: 'always',
            label: l('Always', 'Immer'),
            ex: [
              ex(l('One message per page', 'Eine Botschaft pro Seite'), l('Show the finished kitchen in its house', 'Die fertige Küche in ihrem Haus zeigen'), l('Name the person who writes', 'Den Namen der Person nennen, die schreibt')),
              ex(l('Leave space around the logo', 'Platz um das Logo lassen'), l('The logo in one colour', 'Das Logo in einer Farbe'), l('Black text on white', 'Schwarzer Text auf Weiß')),
            ],
          },
          {
            id: 'never',
            label: l('Never', 'Nie'),
            ex: [
              ex(l("Screenshots without a person's task", 'Screenshots ohne Aufgabe dahinter'), l('Pictures from a catalogue', 'Bilder aus dem Katalog'), l('Stock photos of handshakes', 'Gekaufte Fotos vom Händeschütteln')),
              ex(l('The logo on a busy picture', 'Das Logo auf einem unruhigen Bild'), l('Shadows or wood effects', 'Schatten oder Holzeffekte'), l('Coloured boxes behind text', 'Farbige Kästen hinter Text')),
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'real',
    pillar: 'show',
    title: l('Check', 'Prüfung'),
    question: l('Does it work on real things?', 'Funktioniert es an echten Dingen?'),
    help: l('Try the look on things you really use: your website and an offer, or a van, a sign and an invoice.', 'Probiert das Aussehen an Dingen aus, die ihr wirklich nutzt: Website und Angebot oder Transporter, Schild und Rechnung.'),
    needs: [],
    after: ['idea', 'elements', 'rules'],
    check: 'look',
    fields: [
      {
        id: 'trials',
        label: l('Tried on', 'Ausprobiert an'),
        type: 'rows',
        min: 2,
        max: 4,
        add: l('Add one', 'Hinzufügen'),
        columns: [
          { id: 'image', label: l('Picture', 'Bild'), type: 'image' },
          { id: 'what', label: l('What it is', 'Was es ist'), ex: [ex(l('Website', 'Website'), l('Van', 'Transporter'), l('Offer', 'Angebot')), ex(l('Welcome mail', 'Begrüßungsmail'), l('Offer', 'Angebot'), l('Slides', 'Folien'))] },
        ],
      },
      {
        id: 'lookFit',
        label: l('True for all of them', 'Stimmt bei allen'),
        type: 'chips',
        options: [
          { id: 'us', label: l('It shows who we are', 'Man sieht, wer wir sind') },
          { id: 'not', label: l('It shows none of our "but not"', 'Nichts zeigt unser „aber nicht“') },
          { id: 'covered', label: l('With the logo covered, it is still us', 'Auch mit verdecktem Logo sind wir es') },
          { id: 'apart', label: l('It does not look like the alternatives', 'Es sieht nicht aus wie die Alternativen') },
        ],
      },
    ],
  },
  {
    id: 'touchpoints',
    pillar: 'use',
    title: l('Touchpoints', 'Berührungspunkte'),
    question: l('Where do people meet us?', 'Wo begegnet man uns?'),
    help: l('Start with what customers see most often. Change those first.', 'Fangt mit dem an, was man am häufigsten sieht. Ändert das zuerst.'),
    needs: ['touchpoints'],
    after: ['canvas'],
    fields: [
      {
        id: 'touchpoints',
        label: l('Touchpoints, most important first', 'Berührungspunkte, das Wichtigste zuerst'),
        type: 'rows',
        min: 3,
        max: 8,
        add: l('Add a touchpoint', 'Berührungspunkt hinzufügen'),
        result: true,
        columns: [
          { id: 'where', label: l('Where', 'Wo'), ex: [ex(l('Website', 'Website'), l('Van', 'Transporter'), l('First phone call', 'Erstes Telefonat')), ex(l('Welcome mail', 'Begrüßungsmail'), l('Offer', 'Angebot'), l('Offer', 'Angebot')), ex(l('Support', 'Support'), l('Invoice', 'Rechnung'), l('Profile pages', 'Profilseiten'))] },
          {
            id: 'state',
            label: l('Today', 'Heute'),
            type: 'select',
            options: [
              { id: 'fits', label: l('Fits', 'Passt') },
              { id: 'work', label: l('Needs work', 'Muss sich ändern') },
              { id: 'missing', label: l('Missing', 'Fehlt') },
            ],
          },
          { id: 'who', label: l('Who changes it', 'Wer ändert es') },
        ],
      },
    ],
  },
  {
    id: 'introduce',
    pillar: 'use',
    title: l('Introduce', 'Einführen'),
    question: l('How does the team learn it?', 'Wie lernt das Team es kennen?'),
    help: l('The team first, then the public. Nobody can live a brand they read about on the website.', 'Erst das Team, dann alle anderen. Niemand kann eine Marke leben, von der man auf der Website erfährt.'),
    needs: ['team'],
    judge: { fields: ['team'], criterion: 'It says what people in the team will actually do (a date, an occasion, a small exercise). Sending a document or "communicating the brand" is not good.' },
    weak: l('We communicate the brand to all employees', 'Wir kommunizieren die Marke an alle Mitarbeitenden'),
    better: ex(
      l('One hour on Monday: everyone rewrites one support mail.', 'Eine Stunde am Montag: Alle schreiben eine Support-Mail um.'),
      l('Friday breakfast in the workshop, then we sort the old signs.', 'Freitagsfrühstück in der Werkstatt, danach sortieren wir die alten Schilder aus.'),
      l('Partner meeting: each brings an old offer and rewrites page one.', 'Partnertreffen: Alle bringen ein altes Angebot mit und schreiben Seite eins neu.'),
    ),
    fields: [
      {
        id: 'team',
        label: l('For the team', 'Für das Team'),
        type: 'text',
        result: true,
        ex: ex(
          l('One hour on Monday: everyone rewrites one support mail.', 'Eine Stunde am Montag: Alle schreiben eine Support-Mail um.'),
          l('Friday breakfast in the workshop, then we sort the old signs.', 'Freitagsfrühstück in der Werkstatt, danach sortieren wir die alten Schilder aus.'),
          l('Partner meeting: each brings an old offer and rewrites page one.', 'Partnertreffen: Alle bringen ein altes Angebot mit und schreiben Seite eins neu.'),
        ),
      },
      {
        id: 'public',
        label: l('For everyone else', 'Für alle anderen'),
        type: 'text',
        result: true,
        ex: ex(
          l('New website and welcome mail on the same day.', 'Neue Website und Begrüßungsmail am selben Tag.'),
          l('The van first, the sign in spring.', 'Erst der Transporter, das Schild im Frühling.'),
          l('New offers from January, no announcement.', 'Neue Angebote ab Januar, ohne Ankündigung.'),
        ),
      },
    ],
  },
  {
    id: 'care',
    pillar: 'use',
    title: l('Care', 'Pflege'),
    question: l('Who looks after it?', 'Wer kümmert sich darum?'),
    help: l('A guideline without an owner is soon out of date.', 'Ein Leitfaden, um den sich niemand kümmert, ist bald veraltet.'),
    needs: ['owner'],
    fields: [
      { id: 'owner', label: l('Who answers questions and keeps it up to date', 'Wer Fragen beantwortet und ihn aktuell hält'), type: 'line' },
      {
        id: 'review',
        label: l('We look at it again when…', 'Wir sehen ihn uns wieder an, wenn …'),
        type: 'chips',
        options: [
          { id: 'offer', label: l('our offer changes', 'sich unser Angebot ändert') },
          { id: 'customers', label: l('we serve new customers', 'wir neue Kundschaft haben') },
          { id: 'competitor', label: l('a strong competitor appears', 'starke Konkurrenz auftaucht') },
          { id: 'team', label: l('the team doubles', 'sich das Team verdoppelt') },
          { id: 'described', label: l('customers describe us differently', 'man uns anders beschreibt als wir uns') },
        ],
      },
    ],
  },
]

export const STEPS: Step[] = [START, ...CORE_STEPS, ...LATER_STEPS]

/** The canvas: one line per box, and which boxes have to fit each other. */
export const CANVAS_BOXES = ['purpose', 'audience', 'personality', 'vision', 'difference', 'voice', 'values', 'proof', 'messages'] as const
export const FIT_PAIRS = [
  { id: 'values_personality', steps: ['values', 'personality'], question: 'Would a person like this behave by these values?' },
  { id: 'personality_voice', steps: ['personality', 'voice'], question: 'Would this person talk like this?' },
  { id: 'difference_proof', steps: ['difference', 'proof'], question: 'Does the proof show that the claimed difference is true?' },
  { id: 'difference_tagline', steps: ['difference', 'messages'], question: 'Does the tagline express the difference or what the customer gets from it?' },
  { id: 'audience_voice', steps: ['audience', 'voice'], question: 'Would this audience like to be spoken to like this?' },
] as const

export const stepById = (id: string): Step => {
  const step = STEPS.find((s) => s.id === id)
  if (!step) throw new Error(`unknown brand guideline step "${id}"`)
  return step
}
export const STEP_IDS = STEPS.map((s) => s.id)
