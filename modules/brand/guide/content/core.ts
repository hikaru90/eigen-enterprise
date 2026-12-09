import { ex, exLines, exPicks, l, type Examples, type Step } from '../model'
import { ACTION_VERBS, UN_GOALS, VALUE_OPTIONS, VERB_GROUPS } from './lists'

/**
 * Brand Core (plan/phase-brand-process.md §3): purpose, vision, values, as the workbook's pages
 * 2–10 in its order, with the reference list before the page it feeds (core values before top
 * values). Every word is ours; the examples come from the three example companies (§5): booking
 * software for physio practices, a joinery that builds kitchens, advisers for handing over family
 * firms. Placeholders say what belongs in a field and in which shape (§2).
 */

export const VISION_BETTER: Examples = ex(
  l('To be the quiet front desk of every independent practice.', 'Für jede unabhängige Praxis der stille Empfang sein.'),
  l('To be the kitchen makers of the region’s old houses.', 'Für die alten Häuser der Region die Küchenmacher sein.'),
  l('To be the first call of every family firm facing a handover.', 'Für jeden Familienbetrieb vor der Übergabe der erste Anruf sein.'),
)

export const CORE_STEPS: Step[] = [
  // ─── 1 Purpose ───
  {
    id: 'golden',
    pillar: 'core',
    part: 'purpose',
    number: '1.1',
    page: 2,
    minutes: 5,
    thinking: true,
    feeds: 'purpose',
    diagram: 'golden',
    title: l('What, how, why', 'Was, wie, warum'),
    question: l('Dig from what you do down to why you do it', 'Grabt von dem, was ihr tut, bis zum Warum'),
    help: l('Start on the outside with plain facts, then work inwards.', 'Fangt außen mit Tatsachen an und arbeitet euch nach innen.'),
    why: l(
      'Most companies can say what they sell; few can say why it matters to anyone. Your purpose statement in 1.4 is built from this page, and if the why stays empty here, it turns into a slogan there. Customers and new colleagues remember the why long after they have forgotten the feature list.',
      'Die meisten Firmen können sagen, was sie verkaufen. Wenige können sagen, warum es für irgendwen zählt. Euer Zweck in 1.4 entsteht aus dieser Seite, und bleibt das Warum hier leer, wird dort ein Werbespruch daraus. Kundschaft und neue Kolleg:innen erinnern sich an das Warum noch lange, nachdem sie die Liste der Funktionen vergessen haben.',
    ),
    think: [
      l('What do you do for people that they could not easily do alone? Which verb would a customer use for it?', 'Was tut ihr für Menschen, das sie allein nicht leicht könnten? Welches Verb würde eure Kundschaft dafür benutzen?'),
      l('If you stopped tomorrow, what would your customers miss first: the product, or something it does for them?', 'Wenn ihr morgen aufhört: Was würde eure Kundschaft zuerst vermissen, das Produkt oder etwas, das es für sie tut?'),
      l('How do you work differently from the obvious alternative, in a way a customer could notice?', 'Wie arbeitet ihr anders als die naheliegende Alternative, so dass es Kundschaft merken würde?'),
      l('What do you believe about your field that not everyone in it believes?', 'Was glaubt ihr über eure Branche, das nicht alle darin glauben?'),
      l('What do customers say about you when you are not in the room?', 'Was sagt eure Kundschaft über euch, wenn ihr nicht im Raum seid?'),
    ],
    mistakes: [
      {
        typical: l('A product as the contribution: “an app”, “kitchens”, “consulting”', 'Ein Produkt als Beitrag: „eine App“, „Küchen“, „Beratung“'),
        tip: l('That is what you make. A contribution is what you do for people, a verb they would feel: “take the phone off the front desk”.', 'Das ist, was ihr herstellt. Ein Beitrag ist, was ihr für Menschen tut, ein Verb, das sie spüren: „nehmen dem Empfang das Telefon ab“.'),
      },
      {
        typical: l('A why about the company: “to grow”, “to earn a living”', 'Ein Warum über die Firma: „um zu wachsen“, „um davon zu leben“'),
        tip: l('Money and growth are results, not reasons. Ask why the work is worth doing for the people who pay for it.', 'Geld und Wachstum sind Ergebnisse, keine Gründe. Fragt, warum sich die Arbeit für die lohnt, die dafür bezahlen.'),
      },
      {
        typical: l('A how that everyone claims: “high quality”, “customer focus”', 'Ein Wie, das alle behaupten: „hohe Qualität“, „Kundenorientierung“'),
        tip: l('Write a habit or method a customer could notice, such as “the person who measures also builds”.', 'Schreibt eine Gewohnheit oder Methode, die Kundschaft bemerken würde, etwa „wer misst, baut auch“.'),
      },
      {
        typical: l('An impact far away: “a better world”', 'Eine Wirkung weit weg: „eine bessere Welt“'),
        tip: l('Too far away to see. Say what changes for one customer on an ordinary day.', 'Zu weit weg, um es zu sehen. Sagt, was sich für eine Kundin an einem normalen Tag ändert.'),
      },
    ],
    needs: ['contributions', 'why'],
    fields: [
      {
        id: 'contributions',
        label: l('Contribution', 'Beitrag'),
        hint: l('One line each: what you do for people, starting with a verb.', 'Je eine Zeile: was ihr für Menschen tut, mit einem Verb vorn.'),
        placeholder: l('a verb for what you do for people, e.g. {ex}', 'ein Verb für das, was ihr für Menschen tut, z. B. {ex}'),
        type: 'lines',
        max: 6,
        ex: exLines(
          [
            l('take the phone off the front desk', 'nehmen dem Empfang das Telefon ab'),
            l('fill empty slots in the calendar', 'füllen leere Lücken im Kalender'),
            l('give therapists their evenings back', 'geben Therapeut:innen ihre Abende zurück'),
          ],
          [
            l('build kitchens that fit crooked walls', 'bauen Küchen, die an krumme Wände passen'),
            l('repair what we built', 'reparieren, was wir gebaut haben'),
            l('keep old houses lived in', 'halten alte Häuser bewohnt'),
          ],
          [
            l('get families talking before they sign', 'bringen Familien ins Gespräch, bevor sie unterschreiben'),
            l('translate between the generations', 'übersetzen zwischen den Generationen'),
            l('put a date on the handover', 'geben der Übergabe ein Datum'),
          ],
        ),
      },
      {
        id: 'impactNote',
        label: l('Impact', 'Wirkung'),
        hint: l('What is different for people because you did it.', 'Was für Menschen anders ist, weil ihr es getan habt.'),
        placeholder: l('what changes for one customer on a normal day, e.g. {ex}', 'was sich für eine Kundin an einem normalen Tag ändert, z. B. {ex}'),
        type: 'text',
        ex: ex(
          l('Therapists finish on time, and nobody stays late to call patients back.', 'Therapeut:innen haben pünktlich Feierabend, und niemand bleibt länger, um Patient:innen zurückzurufen.'),
          l('A family keeps living in the house they love, with a kitchen that looks as if it was always there.', 'Eine Familie wohnt weiter in dem Haus, das sie liebt, mit einer Küche, die aussieht, als wäre sie immer da gewesen.'),
          l('The parents step back in peace, and the children take over a firm and a family that still talk.', 'Die Eltern treten in Frieden zurück, und die Kinder übernehmen einen Betrieb und eine Familie, die noch miteinander reden.'),
        ),
      },
      {
        id: 'what',
        label: l('What', 'Was'),
        placeholder: l('what you make or do, in plain facts: how many, for whom, since when', 'was ihr herstellt oder tut, in Tatsachen: wie viel, für wen, seit wann'),
        type: 'text',
        ex: ex(
          l('Booking software that fills and confirms appointments by itself. 12 practices in one city use it.', 'Terminsoftware, die Termine selbst vergibt und bestätigt. 12 Praxen in einer Stadt nutzen sie.'),
          l('We design and build kitchens from solid wood. Five people, one workshop, since 1987.', 'Wir planen und bauen Küchen aus Massivholz. Fünf Leute, eine Werkstatt, seit 1987.'),
          l('We guide family firms through the handover to the next generation. Three partners, about ten handovers a year.', 'Wir begleiten Familienbetriebe bei der Übergabe an die nächste Generation. Drei Partner:innen, etwa zehn Übergaben im Jahr.'),
        ),
      },
      {
        id: 'how',
        label: l('How', 'Wie'),
        placeholder: l('how you work, in a way a customer would notice', 'wie ihr arbeitet, so dass Kundschaft es merkt'),
        type: 'text',
        ex: ex(
          l('Built together with three practices. It confirms, moves and reminds by itself. Setting it up takes one afternoon.', 'Gebaut zusammen mit drei Praxen. Sie bestätigt, verschiebt und erinnert von selbst. Die Einrichtung dauert einen Nachmittag.'),
          l('The person who measures also builds and installs. Solid wood from the region, no chipboard.', 'Wer misst, baut auch und baut ein. Massivholz aus der Region, keine Spanplatte.'),
          l('We speak with every family member alone first. We take no commission from banks or buyers.', 'Wir sprechen zuerst mit jedem Familienmitglied allein. Wir nehmen keine Provision von Banken oder Käufern.'),
        ),
      },
      {
        id: 'why',
        label: l('Why', 'Warum'),
        placeholder: l('We believe that …', 'Wir glauben, dass …'),
        type: 'text',
        ex: ex(
          l('We believe that therapists should spend their time with patients, not with the phone.', 'Wir glauben, dass Therapeut:innen ihre Zeit mit Patient:innen verbringen sollten, nicht mit dem Telefon.'),
          l('We believe that an old house deserves a kitchen made for it, not for a catalogue.', 'Wir glauben, dass ein altes Haus eine Küche verdient, die für es gemacht ist, nicht für einen Katalog.'),
          l('We believe that a firm is only handed over well when the family is still a family afterwards.', 'Wir glauben, dass ein Betrieb nur dann gut übergeben ist, wenn die Familie danach noch eine Familie ist.'),
        ),
      },
      {
        id: 'known',
        label: l('What people say about you today', 'Was andere heute über euch sagen'),
        hint: l('From reviews, mails, conversations. Nothing yet? Leave it empty.', 'Aus Bewertungen, Mails, Gesprächen. Noch nichts? Lasst es leer.'),
        placeholder: l('a sentence a customer really said or wrote', 'ein Satz, den Kundschaft wirklich gesagt oder geschrieben hat'),
        type: 'text',
        ex: ex(
          l('“I forgot it was there. That is the best part.”', '„Ich habe vergessen, dass es da ist. Das ist das Beste daran.“'),
          l('“They came back after two years to adjust one door, without a bill.”', '„Nach zwei Jahren kamen sie noch mal und haben eine Tür nachgestellt, ohne Rechnung.“'),
          l('“They got my father and me to talk again.”', '„Durch sie reden mein Vater und ich wieder miteinander.“'),
        ),
      },
    ],
  },
  {
    id: 'causes',
    pillar: 'core',
    part: 'purpose',
    number: '1.2',
    page: 3,
    minutes: 3,
    thinking: true,
    feeds: 'purpose',
    diagram: 'causes',
    title: l('Causes', 'Anliegen'),
    question: l('Which causes would you stand up for?', 'Für welche Anliegen würdet ihr einstehen?'),
    help: l('Circle up to three.', 'Kreist bis zu drei ein.'),
    why: l(
      'A purpose carries more weight when it connects to something larger than the company. The United Nations’ 17 goals are a shared list of what the world agreed matters. You don’t have to save the planet: one goal your everyday work really touches is enough, and it gives the impact in 1.4 a direction.',
      'Ein Zweck trägt mehr, wenn er mit etwas Größerem als der Firma verbunden ist. Die 17 Ziele der Vereinten Nationen sind eine gemeinsame Liste dessen, worauf sich die Welt als wichtig geeinigt hat. Ihr müsst nicht die Welt retten: Ein Ziel, das eure tägliche Arbeit wirklich berührt, reicht, und es gibt der Wirkung in 1.4 eine Richtung.',
    ),
    think: [
      l('Which goal does your everyday work already touch, even a little?', 'Welches Ziel berührt eure tägliche Arbeit schon, und sei es ein wenig?'),
      l('Which one would your team be proud to name on your website?', 'Welches würde euer Team stolz auf eurer Website nennen?'),
      l('Could you show one thing you do for it? If not, leave it out.', 'Könntet ihr eine Sache zeigen, die ihr dafür tut? Wenn nicht, lasst es weg.'),
    ],
    mistakes: [
      {
        typical: l('Circling many goals to look good', 'Viele Ziele einkreisen, um gut dazustehen'),
        tip: l('Three at most. A cause you can’t show any work for reads as decoration.', 'Höchstens drei. Ein Anliegen, für das ihr keine Arbeit zeigen könnt, wirkt wie Dekoration.'),
      },
      {
        typical: l('Picking the goal that sounds noblest', 'Das Ziel wählen, das am edelsten klingt'),
        tip: l('Pick where your work really changes something, even if it is small, like decent work in your own workshop.', 'Wählt, wo eure Arbeit wirklich etwas ändert, auch wenn es klein ist, etwa gute Arbeit in der eigenen Werkstatt.'),
      },
    ],
    needs: ['causes'],
    fields: [
      {
        id: 'causes',
        label: l('Causes', 'Anliegen'),
        type: 'circle',
        max: 3,
        options: UN_GOALS,
        ex: exPicks(['3', '8'], ['12', '8', '11'], ['8', '5']),
      },
    ],
  },
  {
    id: 'verbs',
    pillar: 'core',
    part: 'purpose',
    number: '1.3',
    page: 4,
    minutes: 3,
    thinking: true,
    feeds: 'purpose',
    diagram: 'verbs',
    title: l('Action verbs', 'Verben'),
    question: l('Find the verb for what you do', 'Findet das Verb für das, was ihr tut'),
    help: l('Circle the verbs that describe what you do for people.', 'Kreist die Verben ein, die beschreiben, was ihr für Menschen tut.'),
    why: l(
      'A purpose stands or falls with its verb. “Offer”, “provide” and “deliver” fit every company and say nothing. The columns go from passing on knowledge to creating something new; where your verbs land shows what kind of difference you make. The verbs you circle are offered in 1.4.',
      'Ein Zweck steht und fällt mit seinem Verb. „Anbieten“, „bereitstellen“ und „liefern“ passen zu jeder Firma und sagen nichts. Die Spalten reichen vom Weitergeben von Wissen bis zum Erschaffen von Neuem. Wo eure Verben landen, zeigt, welche Art von Unterschied ihr macht. Die eingekreisten Verben werden euch in 1.4 angeboten.',
    ),
    think: [
      l('Which verb would a customer use to tell a friend what you did for them?', 'Welches Verb würde eine Kundin benutzen, um einer Freundin zu erzählen, was ihr für sie getan habt?'),
      l('Do you mostly pass something on, help people use it, or make something new with them?', 'Gebt ihr vor allem etwas weiter, helft ihr, es zu nutzen, oder macht ihr mit ihnen etwas Neues?'),
      l('Which verb would you be embarrassed to promise and then fail at? That one carries weight.', 'Bei welchem Verb wäre es euch peinlich, es zu versprechen und dann zu scheitern? Das trägt Gewicht.'),
    ],
    mistakes: [
      {
        typical: l('“Offer”, “provide”, “deliver”', '„Anbieten“, „bereitstellen“, „liefern“'),
        tip: l('These describe a shop counter. Pick a verb that changes something for the customer.', 'Das beschreibt eine Ladentheke. Wählt ein Verb, das für die Kundschaft etwas verändert.'),
      },
      {
        typical: l('A verb circled in every column', 'In jeder Spalte ein Verb eingekreist'),
        tip: l('Circle what you really do most. Verbs in one or two columns are normal.', 'Kreist ein, was ihr wirklich am meisten tut. Verben in ein oder zwei Spalten sind normal.'),
      },
    ],
    needs: ['verbs'],
    fields: [
      {
        id: 'verbs',
        label: l('Action verbs', 'Verben'),
        type: 'circle',
        groups: VERB_GROUPS,
        options: ACTION_VERBS,
        ex: exPicks(['apply:solve', 'analyze:order', 'evaluate:prioritize'], ['create:design', 'apply:produce', 'evaluate:refine'], ['understand:translate', 'analyze:connect', 'evaluate:plan']),
      },
    ],
  },
  {
    id: 'purpose',
    pillar: 'core',
    part: 'purpose',
    number: '1.4',
    page: 5,
    minutes: 5,
    diagram: 'purpose',
    title: l('Purpose statement', 'Zweck'),
    question: l('Say your purpose in one sentence', 'Sagt euren Zweck in einem Satz'),
    help: l('Your main contribution, then what changes because of it.', 'Euer wichtigster Beitrag, dann was sich dadurch ändert.'),
    why: l(
      'This is the first of the nine statements in your framework, and the others lean on it: the vision says where the purpose leads, the values say how you pursue it. One sentence forces a choice. If you need two contributions, you are describing two companies.',
      'Das ist die erste der neun Aussagen eures Rahmens, und die anderen stützen sich darauf: Die Vision sagt, wohin der Zweck führt, die Werte sagen, wie ihr ihm folgt. Ein Satz zwingt zur Wahl. Braucht ihr zwei Beiträge, beschreibt ihr zwei Firmen.',
    ),
    think: [
      l('Which contribution from 1.1 would you keep if you could keep only one?', 'Welchen Beitrag aus 1.1 würdet ihr behalten, wenn ihr nur einen behalten dürftet?'),
      l('Who exactly is better off, and how would they notice?', 'Wem genau geht es besser, und woran merken sie es?'),
      l('Read it with a competitor’s name in front. If it still works, it is not yours yet.', 'Lest den Satz mit dem Namen der Konkurrenz davor. Passt er dann noch, ist er noch nicht eurer.'),
    ],
    mistakes: [
      {
        typical: l('“To deliver innovative solutions that empower businesses”', '„Innovative Lösungen liefern, die Unternehmen voranbringen“'),
        tip: l('Every company could sign that. Name what you do and for whom it changes something.', 'Das könnte jede Firma unterschreiben. Nennt, was ihr tut und für wen sich dadurch etwas ändert.'),
      },
      {
        typical: l('Two contributions joined with “and”', 'Zwei Beiträge, mit „und“ verbunden'),
        tip: l('Keep the one you would keep if you had to choose. The other can live in How.', 'Behaltet den, den ihr behalten würdet, wenn ihr wählen müsstet. Der andere passt ins Wie.'),
      },
      {
        typical: l('An impact about yourselves: “so that we grow”', 'Eine Wirkung über euch selbst: „damit wir wachsen“'),
        tip: l('The “so that” is about the people you serve, not about the company.', 'Das „damit“ handelt von den Menschen, für die ihr arbeitet, nicht von der Firma.'),
      },
    ],
    verdicts: {
      generic: l('A competitor could sign this. Put in what only you do: the verb from 1.1 a customer would recognise.', 'Das könnte die Konkurrenz unterschreiben. Setzt ein, was nur ihr tut: das Verb aus 1.1, das Kundschaft wiedererkennen würde.'),
      vague: l('This can’t be pictured yet. Replace the big words with what a customer would see change on an ordinary day.', 'Das kann man sich noch nicht vorstellen. Ersetzt die großen Worte durch das, was sich für eine Kundin an einem normalen Tag sichtbar ändert.'),
      several: l('Two contributions are in here. Keep the one you would keep if you had to choose, and move the other to How.', 'Hier stecken zwei Beiträge drin. Behaltet den, den ihr behalten würdet, wenn ihr wählen müsstet, und schiebt den anderen ins Wie.'),
      inward: l('The sentence is about the company. Turn the “so that” around: what is better for the people you serve?', 'Der Satz handelt von der Firma. Dreht das „damit“ um: Was ist für die Menschen besser, für die ihr arbeitet?'),
      off_question: l('This doesn’t say what you contribute and what changes. Start with a verb for what you do, then “so that” and the change.', 'Das sagt nicht, was ihr beitragt und was sich ändert. Fangt mit einem Verb für das an, was ihr tut, dann „damit“ und die Veränderung.'),
    },
    needs: ['purpose'],
    after: ['golden'],
    today: 'purpose',
    good: l('A competitor could not sign this sentence unchanged.', 'Die Konkurrenz könnte diesen Satz nicht unverändert unterschreiben.'),
    judge: {
      fields: ['purpose'],
      criterion:
        'One sentence in the shape "To [contribution], so that [impact]": one contribution this company makes for people, said with a verb (not a product), and what changes for particular people because of it. A competitor in another niche could not sign it unchanged.',
    },
    suggest: { field: 'purpose', needs: ['what'], task: 'the purpose: one sentence of the shape "To [contribution], so that [impact]", one contribution said with a verb and what changes for the company’s customers because of it' },
    weak: l('To deliver innovative solutions that empower businesses', 'Innovative Lösungen liefern, die Unternehmen voranbringen'),
    better: ex(
      l('To take the phone off the front desk, so that therapists spend their time on patients.', 'Wir nehmen dem Empfang das Telefon ab, damit Therapeut:innen Zeit für ihre Patient:innen haben.'),
      l('To build kitchens that fit the house, so that old houses stay lived in.', 'Wir bauen Küchen, die zum Haus passen, damit alte Häuser bewohnt bleiben.'),
      l('To get families talking before they sign, so that the firm and the family both survive.', 'Wir bringen Familien ins Gespräch, bevor sie unterschreiben, damit Betrieb und Familie überleben.'),
    ),
    fields: [
      {
        id: 'contribution',
        label: l('Contribution', 'Beitrag'),
        placeholder: l('the one contribution you keep, starting with a verb, e.g. {ex}', 'der eine Beitrag, den ihr behaltet, mit einem Verb vorn, z. B. {ex}'),
        type: 'line',
        ex: ex(
          l('take the phone off the front desk', 'nehmen dem Empfang das Telefon ab'),
          l('build kitchens that fit the house', 'bauen Küchen, die zum Haus passen'),
          l('get families talking before they sign', 'bringen Familien ins Gespräch, bevor sie unterschreiben'),
        ),
      },
      {
        id: 'impact',
        label: l('Impact', 'Wirkung'),
        placeholder: l('what changes for the people you serve, e.g. {ex}', 'was sich für die Menschen ändert, für die ihr arbeitet, z. B. {ex}'),
        type: 'line',
        ex: ex(
          l('therapists spend their time on patients', 'Therapeut:innen Zeit für ihre Patient:innen haben'),
          l('old houses stay lived in', 'alte Häuser bewohnt bleiben'),
          l('the firm and the family both survive', 'Betrieb und Familie überleben'),
        ),
      },
      {
        id: 'purpose',
        label: l('Our purpose', 'Unser Zweck'),
        type: 'text',
        result: true,
        join: l('To {contribution}, so that {impact}.', 'Wir {contribution}, damit {impact}.'),
        frames: [{ id: 'purpose', label: l('Purpose', 'Zweck'), text: l('To {contribution}, so that {impact}.', 'Wir {contribution}, damit {impact}.') }],
      },
    ],
  },

  // ─── 2 Vision ───
  {
    id: 'horizon',
    pillar: 'core',
    part: 'vision',
    number: '2.1',
    page: 6,
    minutes: 5,
    thinking: true,
    feeds: 'vision',
    diagram: 'horizon',
    title: l('Timeline', 'Zeitleiste'),
    question: l('Picture where you are going', 'Stellt euch vor, wohin ihr geht'),
    help: l('Walk from today to fifteen years from now.', 'Geht von heute bis in fünfzehn Jahre.'),
    why: l(
      'A vision is a picture, not a mood. Walking the line from today to fifteen years makes the picture concrete step by step, and it shows whether the steps add up. The aspiration and the ideal below are the raw material for your vision statement in 2.2.',
      'Eine Vision ist ein Bild, keine Stimmung. Wer die Linie von heute bis in fünfzehn Jahre abschreitet, macht das Bild Schritt für Schritt konkret und sieht, ob die Schritte zusammenpassen. Anspruch und Ideal darunter sind das Rohmaterial für eure Vision in 2.2.',
    ),
    think: [
      l('If a visitor came by in five years, what would they see, count and hear?', 'Käme in fünf Jahren jemand zu Besuch: Was würde er sehen, zählen und hören?'),
      l('What would have to be true in ten years for you to say: we made it?', 'Was müsste in zehn Jahren wahr sein, damit ihr sagt: Wir haben es geschafft?'),
      l('In fifteen years, what is different in your customers’ world because you exist?', 'Was ist in fünfzehn Jahren in der Welt eurer Kundschaft anders, weil es euch gibt?'),
      l('Would you still want to work in the company you describe?', 'Würdet ihr in der Firma, die ihr beschreibt, noch arbeiten wollen?'),
    ],
    mistakes: [
      {
        typical: l('A feeling: “a better world”, “success”', 'Ein Gefühl: „eine bessere Welt“, „Erfolg“'),
        tip: l('A feeling can’t be checked. Write what someone could see or count.', 'Ein Gefühl kann man nicht prüfen. Schreibt, was man sehen oder zählen könnte.'),
      },
      {
        typical: l('Only numbers: revenue, headcount', 'Nur Zahlen: Umsatz, Köpfe'),
        tip: l('Numbers help, but add what they mean for customers: “2,000 practices, half of them by referral”.', 'Zahlen helfen, aber sagt dazu, was sie für Kundschaft bedeuten: „2.000 Praxen, die Hälfte durch Empfehlung“.'),
      },
      {
        typical: l('Fifteen years that look like today, only bigger', 'Fünfzehn Jahre, die aussehen wie heute, nur größer'),
        tip: l('Let the far end be different in kind, not only in size: what exists then that doesn’t exist now?', 'Lasst das ferne Ende anders sein, nicht nur größer: Was gibt es dann, das es heute nicht gibt?'),
      },
    ],
    needs: ['now', 'later'],
    fields: [
      {
        id: 'now',
        label: l('Now', 'Heute'),
        placeholder: l('where you stand today, in facts, e.g. {ex}', 'wo ihr heute steht, in Tatsachen, z. B. {ex}'),
        type: 'text',
        ex: ex(l('12 practices in one city, all found through friends.', '12 Praxen in einer Stadt, alle über Bekannte gefunden.'), l('20 kitchens a year, all by word of mouth.', '20 Küchen im Jahr, alle durch Empfehlung.'), l('Ten handovers a year, most of them late.', 'Zehn Übergaben im Jahr, die meisten zu spät.')),
      },
      {
        id: 'later',
        label: l('In 5 years', 'In 5 Jahren'),
        placeholder: l('what a visitor would see: how many customers, where, known for what, e.g. {ex}', 'was jemand zu Besuch sehen würde: wie viele Kund:innen, wo, wofür bekannt, z. B. {ex}'),
        type: 'text',
        ex: ex(
          l('2,000 practices, half of them by referral.', '2.000 Praxen, die Hälfte durch Empfehlung.'),
          l('Booked a year ahead, two apprentices every year.', 'Ein Jahr im Voraus ausgebucht, jedes Jahr zwei Lehrlinge.'),
          l('Families call five years before the handover.', 'Familien melden sich fünf Jahre vor der Übergabe.'),
        ),
      },
      {
        id: 'y10',
        label: l('In 10 years', 'In 10 Jahren'),
        placeholder: l('what has to be true for you to say “we made it”, e.g. {ex}', 'was wahr sein muss, damit ihr sagt „geschafft“, z. B. {ex}'),
        type: 'text',
        ex: ex(
          l('Practices recommend us to each other without being asked. A front desk is a choice, not a must.', 'Praxen empfehlen uns einander, ohne dass jemand fragt. Ein Empfang ist eine Wahl, kein Muss.'),
          l('Our apprentices lead their own jobs. Architects call us before they draw a kitchen.', 'Unsere Lehrlinge führen eigene Aufträge. Architekt:innen rufen uns an, bevor sie eine Küche zeichnen.'),
          l('Chambers and banks send families to us first. Half of them come before anyone is ill.', 'Kammern und Banken schicken Familien zuerst zu uns. Die Hälfte kommt, bevor jemand krank ist.'),
        ),
      },
      {
        id: 'y15',
        label: l('In 15 years', 'In 15 Jahren'),
        placeholder: l('what is different in your customers’ world because you exist, e.g. {ex}', 'was in der Welt eurer Kundschaft anders ist, weil es euch gibt, z. B. {ex}'),
        type: 'text',
        ex: ex(
          l('No therapist stays late for the phone. Small practices can stay small and still run smoothly.', 'Keine Therapeutin bleibt wegen des Telefons länger. Kleine Praxen können klein bleiben und laufen trotzdem rund.'),
          l('Old houses in the region keep their character. People learn here how kitchens are built to last.', 'Alte Häuser in der Region behalten ihren Charakter. Hier lernt man, wie Küchen für lange gebaut werden.'),
          l('A planned handover is normal in family firms. Fewer firms close because nobody talked.', 'Eine geplante Übergabe ist in Familienbetrieben normal. Weniger Betriebe schließen, weil niemand geredet hat.'),
        ),
      },
      {
        id: 'aspiration',
        label: l('Aspiration', 'Anspruch'),
        hint: l('What you want to be, at your best.', 'Was ihr sein wollt, in eurer besten Form.'),
        placeholder: l('what you want to be for your customers, e.g. {ex}', 'was ihr für eure Kundschaft sein wollt, z. B. {ex}'),
        type: 'text',
        ex: ex(
          l('the quiet front desk every independent practice relies on', 'der stille Empfang, auf den sich jede unabhängige Praxis verlässt'),
          l('the first name people here think of when they renovate an old house', 'der erste Name, an den man hier denkt, wenn man ein altes Haus renoviert'),
          l('the people families call before the first difficult conversation', 'die Leute, die Familien vor dem ersten schwierigen Gespräch anrufen'),
        ),
      },
      {
        id: 'ideal',
        label: l('Ideal', 'Ideal'),
        hint: l('The world you work towards.', 'Die Welt, auf die ihr hinarbeitet.'),
        placeholder: l('the world you work towards, starting with “a …”, e.g. {ex}', 'die Welt, auf die ihr hinarbeitet, mit „eine …“ vorn, z. B. {ex}'),
        type: 'text',
        ex: ex(
          l('a practice where nobody has to sit at the desk to keep the day running', 'eine Praxis, in der niemand am Empfang sitzen muss, damit der Tag läuft'),
          l('a region where old houses stay lived in, with kitchens made for them', 'eine Region, in der alte Häuser bewohnt bleiben, mit Küchen, die für sie gemacht sind'),
          l('a family firm handed over while everyone still sits at one table', 'ein Familienbetrieb, der übergeben wird, während alle noch an einem Tisch sitzen'),
        ),
      },
    ],
  },
  {
    id: 'vision',
    pillar: 'core',
    part: 'vision',
    number: '2.2',
    page: 7,
    minutes: 5,
    diagram: 'vision',
    title: l('Vision statement', 'Vision'),
    question: l('Say your vision in one sentence', 'Sagt eure Vision in einem Satz'),
    help: l('Choose one of two shapes and fill its blanks.', 'Wählt eine von zwei Formen und füllt ihre Lücken.'),
    why: l(
      'The vision statement boils the picture from 2.1 down to one line people can carry with them. There are two shapes: an ideal, the world you work towards, or an aspiration, what you want to be and in which category. The category matters: it says which game you play, and so who you measure yourselves against.',
      'Die Vision bringt das Bild aus 2.1 auf eine Zeile, die man mitnehmen kann. Es gibt zwei Formen: ein Ideal, die Welt, auf die ihr hinarbeitet, oder einen Anspruch, was ihr sein wollt und in welchem Feld. Das Feld ist wichtig: Es sagt, welches Spiel ihr spielt, und damit, an wem ihr euch messt.',
    ),
    think: [
      l('Which shape feels truer: the world you want, or the place you want to have in it?', 'Welche Form fühlt sich wahrer an: die Welt, die ihr wollt, oder euer Platz darin?'),
      l('In which category do you want to be the one people compare others with? Narrow beats big.', 'In welchem Feld wollt ihr der Maßstab sein, an dem man andere misst? Eng schlägt groß.'),
      l('Could someone check in fifteen years whether this came true?', 'Könnte jemand in fünfzehn Jahren prüfen, ob es eingetreten ist?'),
    ],
    mistakes: [
      {
        typical: l('“To be a leading global provider”', '„Ein weltweit führender Anbieter sein“'),
        tip: l('Leading in what, for whom? Name the category and how one would know you got there.', 'Führend worin, für wen? Nennt das Feld und woran man merkt, dass ihr angekommen seid.'),
      },
      {
        typical: l('A category as wide as an industry: “software”, “consulting”', 'Ein Feld so breit wie eine Branche: „Software“, „Beratung“'),
        tip: l('Narrow it until you could name your rivals in it: “booking for independent practices”.', 'Macht es so eng, dass ihr die Konkurrenz darin benennen könnt: „Termine für unabhängige Praxen“.'),
      },
      {
        typical: l('An ideal that is a mood: “a happier world”', 'Ein Ideal, das eine Stimmung ist: „eine glücklichere Welt“'),
        tip: l('Make it a world someone could walk into: who does what differently there?', 'Macht daraus eine Welt, die man betreten könnte: Wer tut dort was anders?'),
      },
    ],
    verdicts: {
      generic: l('Others in your field could say the same. Use the picture from your 15-year point that only you would paint.', 'Andere in eurer Branche könnten das auch sagen. Nehmt das Bild aus eurem 15-Jahre-Punkt, das nur ihr malen würdet.'),
      vague: l('Nobody could check this later. Name who does what differently, or narrow the category.', 'Das könnte später niemand prüfen. Nennt, wer was anders tut, oder macht das Feld enger.'),
      several: l('Two visions in one. Pick a shape, ideal or aspiration, and keep only that.', 'Zwei Visionen in einer. Wählt eine Form, Ideal oder Anspruch, und behaltet nur diese.'),
      inward: l('This is about size or rank. Say what is different for your customers when you get there.', 'Das handelt von Größe oder Rang. Sagt, was für eure Kundschaft anders ist, wenn ihr dort seid.'),
      off_question: l('This doesn’t describe a future. Use one of the two shapes and fill its blanks.', 'Das beschreibt keine Zukunft. Nehmt eine der beiden Formen und füllt ihre Lücken.'),
    },
    needs: ['vision'],
    after: ['purpose', 'horizon'],
    today: 'vision',
    good: l('Someone could check later whether it came true.', 'Man könnte später nachsehen, ob es eingetreten ist.'),
    judge: {
      fields: ['vision'],
      criterion:
        'One sentence, either an ideal ("Our vision: a …": a state of the world or of the company’s customers) or an aspiration with a category ("To be … of …"), concrete enough that someone could later check whether it came true. A named category is a field narrow enough to name rivals in. Being "leading", "the best" or "successful" alone is not a state anyone can check.',
    },
    suggest: { field: 'vision', needs: ['what'], task: 'the vision: one sentence, either an ideal ("Our vision: a …") or "To be [aspiration] of [category]", concrete enough to check later' },
    weak: l('To be a leading global provider', 'Ein weltweit führender Anbieter sein'),
    better: VISION_BETTER,
    fields: [
      {
        id: 'visionFrame',
        label: l('Shape', 'Form'),
        type: 'cards',
        options: [
          { id: 'ideal', label: l('Ideal', 'Ideal'), text: l('The world you work towards.', 'Die Welt, auf die ihr hinarbeitet.') },
          { id: 'aspire', label: l('Aspiration and category', 'Anspruch und Feld'), text: l('What you want to be, and where.', 'Was ihr sein wollt, und wo.') },
        ],
      },
      {
        id: 'visionIdeal',
        label: l('Ideal', 'Ideal'),
        placeholder: [
          l('{ideal}', '{ideal}'),
          l('the world you work towards, e.g. {ex}', 'die Welt, auf die ihr hinarbeitet, z. B. {ex}'),
        ],
        type: 'line',
        ex: ex(
          l('a practice where nobody has to sit at the desk to keep the day running', 'eine Praxis, in der niemand am Empfang sitzen muss, damit der Tag läuft'),
          l('a region where old houses stay lived in, with kitchens made for them', 'eine Region, in der alte Häuser bewohnt bleiben, mit Küchen, die für sie gemacht sind'),
          l('a family firm handed over while everyone still sits at one table', 'ein Familienbetrieb, der übergeben wird, während alle noch an einem Tisch sitzen'),
        ),
      },
      {
        id: 'visionBe',
        label: l('Aspiration', 'Anspruch'),
        placeholder: l('what you want to be, e.g. {ex}', 'was ihr sein wollt, z. B. {ex}'),
        type: 'line',
        ex: ex(l('the quiet front desk', 'der stille Empfang'), l('the kitchen makers', 'die Küchenmacher'), l('the first call', 'der erste Anruf')),
      },
      {
        id: 'category',
        label: l('Category', 'Feld'),
        placeholder: l('the field you want to lead, narrow enough to name rivals, e.g. {ex}', 'das Feld, in dem ihr vorn sein wollt, eng genug, um die Konkurrenz zu nennen, z. B. {ex}'),
        type: 'line',
        ex: ex(l('every independent practice', 'jede unabhängige Praxis'), l('the region’s old houses', 'die alten Häuser der Region'), l('every family firm facing a handover', 'jeden Familienbetrieb vor der Übergabe')),
      },
      {
        id: 'vision',
        label: l('Our vision', 'Unsere Vision'),
        type: 'text',
        result: true,
        ex: VISION_BETTER,
        frameField: 'visionFrame',
        frames: [
          { id: 'ideal', label: l('Ideal', 'Ideal'), text: l('Our vision: {visionIdeal}.', 'Unsere Vision: {visionIdeal}.') },
          { id: 'aspire', label: l('Aspiration and category', 'Anspruch und Feld'), text: l('To be {visionBe} of {category}.', 'Für {category} {visionBe} sein.') },
        ],
      },
    ],
  },

  // ─── 3 Values ───
  {
    id: 'feelings',
    pillar: 'core',
    part: 'values',
    number: '3.1',
    page: 8,
    minutes: 10,
    thinking: true,
    feeds: 'values',
    diagram: 'feelings',
    title: l('Experiences and feelings', 'Erlebnisse und Gefühle'),
    question: l('What should it feel like to deal with you?', 'Wie soll es sich anfühlen, mit euch zu tun zu haben?'),
    help: l('The bad you want to avoid, the good you want to create.', 'Das Schlechte, das ihr vermeiden wollt, das Gute, das ihr schaffen wollt.'),
    why: l(
      'Values are easy to name and hard to mean. So start from the other end: what customers experience with you and how it makes them feel, the bad you want to spare them and the good you want to give them. Your values in 3.3 are then the promises that make the good side likely.',
      'Werte sind leicht genannt und schwer gemeint. Fangt deshalb am anderen Ende an: was Kundschaft mit euch erlebt und wie sie sich dabei fühlt, das Schlechte, das ihr ihr ersparen, und das Gute, das ihr ihr geben wollt. Eure Werte in 3.3 sind dann die Versprechen, die die gute Seite wahrscheinlich machen.',
    ),
    think: [
      l('Remember your worst experience as a customer in your own field. What happened, and how did it feel?', 'Denkt an euer schlechtestes Erlebnis als Kundschaft in eurer eigenen Branche. Was ist passiert, und wie hat es sich angefühlt?'),
      l('What would a customer tell a friend after a really good day with you?', 'Was würde eine Kundin nach einem richtig guten Tag mit euch einer Freundin erzählen?'),
      l('Which feeling do you want people to have when they see your name in their inbox?', 'Welches Gefühl sollen Leute haben, wenn sie euren Namen im Posteingang sehen?'),
      l('Which of the bad experiences could happen at your company today?', 'Welches der schlechten Erlebnisse könnte heute bei euch passieren?'),
    ],
    mistakes: [
      {
        typical: l('Only nice words on the positive side: “great service”', 'Nur schöne Worte auf der guten Seite: „toller Service“'),
        tip: l('Write what happens: “a person answers within the hour”. Feelings go in the row below.', 'Schreibt, was passiert: „binnen einer Stunde antwortet ein Mensch“. Gefühle kommen in die Zeile darunter.'),
      },
      {
        typical: l('Experiences and feelings mixed up', 'Erlebnisse und Gefühle vermischt'),
        tip: l('An experience is what happens (waiting on hold). A feeling is what it does to you (helpless). Keep them in their rows.', 'Ein Erlebnis ist, was passiert (in der Warteschleife hängen). Ein Gefühl ist, was es mit einem macht (hilflos). Lasst beide in ihrer Zeile.'),
      },
      {
        typical: l('The negative side left empty', 'Die schlechte Seite bleibt leer'),
        tip: l('The bad side is where values come from. If nothing comes to mind, read your competitors’ reviews.', 'Aus der schlechten Seite entstehen die Werte. Fällt euch nichts ein, lest die Bewertungen der Konkurrenz.'),
      },
    ],
    needs: ['expPos', 'feelPos'],
    fields: [
      {
        id: 'expNeg',
        label: l('Negative experiences', 'Schlechte Erlebnisse'),
        placeholder: l('something that goes wrong for customers in your field, e.g. {ex}', 'etwas, das für Kundschaft in eurer Branche schiefgeht, z. B. {ex}'),
        type: 'lines',
        max: 10,
        ex: exLines(
          [l('patients call and nobody answers', 'Patient:innen rufen an und niemand geht ran'), l('double bookings on Monday morning', 'Doppelbuchungen am Montagmorgen'), l('a contract you can only cancel once a year', 'ein Vertrag, den man nur einmal im Jahr kündigen kann')],
          [l('the kitchen arrives and doesn’t fit', 'die Küche kommt und passt nicht'), l('the fitter has never seen the plan', 'der Monteur hat den Plan nie gesehen'), l('nobody comes back to fix the door', 'niemand kommt wieder, um die Tür zu richten')],
          [l('the adviser talks only to the father', 'der Berater redet nur mit dem Vater'), l('a number on the table before anyone has spoken', 'eine Zahl auf dem Tisch, bevor jemand geredet hat'), l('a bank’s product sneaks into the plan', 'ein Bankprodukt schleicht sich in den Plan')],
        ),
      },
      {
        id: 'expPos',
        label: l('Positive experiences', 'Gute Erlebnisse'),
        placeholder: l('something that goes right with you, e.g. {ex}', 'etwas, das bei euch gut läuft, z. B. {ex}'),
        type: 'lines',
        max: 10,
        ex: exLines(
          [l('the calendar fills itself overnight', 'der Kalender füllt sich über Nacht'), l('a person answers within the hour', 'binnen einer Stunde antwortet ein Mensch'), l('you can cancel any month', 'man kann jeden Monat kündigen')],
          [l('the person who measured installs it', 'wer gemessen hat, baut ein'), l('the price doesn’t change after the offer', 'der Preis ändert sich nach dem Angebot nicht'), l('they come back after two years, without a bill', 'sie kommen nach zwei Jahren wieder, ohne Rechnung')],
          [l('everyone is heard alone first', 'alle werden zuerst allein gehört'), l('the date is set and kept', 'der Termin steht und wird gehalten'), l('nobody earns from the deal', 'niemand verdient am Geschäft')],
        ),
      },
      {
        id: 'feelNeg',
        label: l('Negative feelings', 'Schlechte Gefühle'),
        placeholder: l('a word for how the bad moment feels, e.g. {ex}', 'ein Wort dafür, wie sich der schlechte Moment anfühlt, z. B. {ex}'),
        type: 'lines',
        max: 10,
        ex: exLines(
          [l('rushed', 'gehetzt'), l('guilty', 'schuldig'), l('trapped', 'gefangen')],
          [l('cheated', 'betrogen'), l('alone with it', 'allein gelassen'), l('stuck', 'festgefahren')],
          [l('passed over', 'übergangen'), l('pushed', 'gedrängt'), l('suspicious', 'misstrauisch')],
        ),
      },
      {
        id: 'feelPos',
        label: l('Positive feelings', 'Gute Gefühle'),
        placeholder: l('a word for how the good moment feels, e.g. {ex}', 'ein Wort dafür, wie sich der gute Moment anfühlt, z. B. {ex}'),
        type: 'lines',
        max: 10,
        ex: exLines(
          [l('calm', 'ruhig'), l('in control', 'im Griff'), l('free', 'frei')],
          [l('looked after', 'gut aufgehoben'), l('proud', 'stolz'), l('at home', 'zu Hause')],
          [l('heard', 'gehört'), l('relieved', 'erleichtert'), l('safe', 'sicher')],
        ),
      },
    ],
  },
  {
    id: 'valueList',
    pillar: 'core',
    part: 'values',
    number: '3.2',
    page: 10,
    minutes: 5,
    thinking: true,
    feeds: 'values',
    diagram: 'valueList',
    title: l('Core values', 'Werte'),
    question: l('Circle the values that are really yours', 'Kreist die Werte ein, die wirklich eure sind'),
    help: l('Circle freely, then add your own.', 'Kreist frei ein und ergänzt eigene.'),
    why: l(
      'These are values companies often name. Circling is easy, so be strict: a value is only yours if you already act on it when nobody is watching, and if keeping it would cost you something. What you circle here is offered first in 3.3, where you keep three to five.',
      'Das sind Werte, die Firmen oft nennen. Einkreisen ist leicht, seid also streng: Ein Wert ist nur dann eurer, wenn ihr schon danach handelt, wenn niemand hinsieht, und wenn es euch etwas kosten würde, ihn zu halten. Was ihr hier einkreist, wird euch in 3.3 zuerst angeboten, wo ihr drei bis fünf behaltet.',
    ),
    think: [
      l('Which value did you act on last month, even though it cost time or money?', 'Nach welchem Wert habt ihr letzten Monat gehandelt, obwohl es Zeit oder Geld gekostet hat?'),
      l('Which value would your team name about you without being asked?', 'Welchen Wert würde euer Team über euch nennen, ohne gefragt zu werden?'),
      l('Which word do you circle only because it sounds good? Take the ring off again.', 'Welches Wort kreist ihr nur ein, weil es gut klingt? Nehmt den Kreis wieder weg.'),
      l('Is one of your values missing from the list? Add it in your own words.', 'Fehlt einer eurer Werte in der Liste? Ergänzt ihn in euren Worten.'),
    ],
    mistakes: [
      {
        typical: l('Most of the list circled', 'Fast die ganze Liste eingekreist'),
        tip: l('If everything is a value, nothing guides a decision. Circle what you would defend in a hard week.', 'Wenn alles ein Wert ist, leitet keiner eine Entscheidung. Kreist ein, was ihr in einer harten Woche verteidigen würdet.'),
      },
      {
        typical: l('Values every company has: “quality”, “honesty”', 'Werte, die jede Firma hat: „Qualität“, „Ehrlichkeit“'),
        tip: l('Fine to circle, but in 3.3 say what it means at your place, or it says nothing.', 'Einkreisen ist in Ordnung, aber sagt in 3.3, was es bei euch heißt, sonst sagt es nichts.'),
      },
    ],
    needs: ['valuePool'],
    fields: [
      {
        id: 'valuePool',
        label: l('Values', 'Werte'),
        type: 'circle',
        aid: true,
        own: 'valueOwn',
        options: VALUE_OPTIONS,
        ex: exPicks(['honesty', 'trustworthiness', 'balance', 'respect'], ['honesty', 'punctuality', 'competency', 'beauty'], ['respect', 'fairness', 'trustworthiness', 'peace']),
      },
      {
        id: 'valueOwn',
        label: l('Your own values', 'Eigene Werte'),
        placeholder: l('a value in your own words, e.g. {ex}', 'ein Wert in euren Worten, z. B. {ex}'),
        type: 'lines',
        max: 6,
        ex: exLines([l('Simplicity', 'Einfachheit')], [l('Craft', 'Handwerk')], [l('Independence', 'Unabhängigkeit'), l('Discretion', 'Diskretion')]),
      },
    ],
  },
  {
    id: 'values',
    pillar: 'core',
    part: 'values',
    number: '3.3',
    page: 9,
    minutes: 10,
    diagram: 'topValues',
    title: l('Top values', 'Top-Werte'),
    question: l('Keep three to five values and say what they stand for', 'Behaltet drei bis fünf Werte und sagt, wofür sie stehen'),
    help: l('One value per row, with what it means at your company.', 'Ein Wert pro Zeile, mit dem, was er bei euch heißt.'),
    why: l(
      'Three to five values are few enough to remember and enough to guide a hard decision. Each needs a sentence that says what it means at your company, because “honesty” means something different at a bank and at a joinery. Name what a value costs you, and you know it is real.',
      'Drei bis fünf Werte sind wenig genug, um sie sich zu merken, und genug, um eine schwere Entscheidung zu leiten. Jeder braucht einen Satz, der sagt, was er bei euch heißt, denn „Ehrlichkeit“ heißt bei einer Bank etwas anderes als in einer Schreinerei. Nennt, was ein Wert euch kostet, und ihr wisst, dass er echt ist.',
    ),
    think: [
      l('Which of your circled values make the good experiences from 3.1 likely?', 'Welche eurer eingekreisten Werte machen die guten Erlebnisse aus 3.1 wahrscheinlich?'),
      l('For each value: what would a customer see you do because of it?', 'Für jeden Wert: Was würde Kundschaft euch deshalb tun sehen?'),
      l('When did a value last cost you a deal, an hour or a customer?', 'Wann hat euch ein Wert zuletzt einen Auftrag, eine Stunde oder eine Kundin gekostet?'),
      l('Would your team recognise the company in these sentences?', 'Würde euer Team die Firma in diesen Sätzen wiedererkennen?'),
    ],
    mistakes: [
      {
        typical: l('“Integrity: we act with integrity in everything we do”', '„Integrität: Wir handeln in allem integer“'),
        tip: l('A value explained by itself says nothing. Write what someone could watch you do.', 'Ein Wert, der sich selbst erklärt, sagt nichts. Schreibt, was man euch tun sehen könnte.'),
      },
      {
        typical: l('Six values or more', 'Sechs Werte oder mehr'),
        tip: l('Five at most. Merge the ones that mean the same thing in practice.', 'Höchstens fünf. Legt die zusammen, die im Alltag dasselbe bedeuten.'),
      },
      {
        typical: l('A “cost” that is a benefit: “we attract better clients”', 'Ein „Preis“, der ein Vorteil ist: „wir ziehen bessere Kundschaft an“'),
        tip: l('A cost is a real loss: money, time, deals you turn down. Leave it empty rather than dress it up.', 'Ein Preis ist ein echter Verlust: Geld, Zeit, Aufträge, die ihr ablehnt. Lasst ihn lieber leer, als ihn schönzureden.'),
      },
    ],
    verdicts: {
      generic: l('These would fit any company. Say what each value means here, so that a stranger could tell it is yours.', 'Das passt zu jeder Firma. Sagt, was jeder Wert bei euch heißt, so dass eine Fremde erkennt, dass es eurer ist.'),
      vague: l('Behaviour is missing. For each value, write one thing a customer could see you do.', 'Es fehlt das Verhalten. Schreibt zu jedem Wert eine Sache, die Kundschaft euch tun sehen könnte.'),
      several: l('Some rows hold more than one value. One value per row, each with its own sentence.', 'Manche Zeilen enthalten mehr als einen Wert. Ein Wert pro Zeile, jeder mit eigenem Satz.'),
      inward: l('These praise the company. Describe what you do for customers because of each value.', 'Das lobt die Firma. Beschreibt, was ihr wegen jedes Werts für eure Kundschaft tut.'),
      off_question: l('These aren’t values with what they stand for. Name a value, then a sentence on what it means at your place.', 'Das sind keine Werte mit dem, wofür sie stehen. Nennt einen Wert, dann einen Satz dazu, was er bei euch heißt.'),
    },
    needs: ['values'],
    after: ['feelings'],
    today: 'values',
    good: l('A customer could see each value in what we do.', 'Kundschaft könnte jeden Wert an dem sehen, was wir tun.'),
    judge: {
      fields: ['values'],
      criterion:
        'Three to five values, each explained by what it stands for at this company as behaviour someone could watch it do; together they make the positive experiences and feelings the company wants for its customers likely. What a value costs, when given, is a real loss (money, time, customers). A value explained by itself or by praise is not good.',
    },
    weak: l('Integrity: we act with integrity in everything we do', 'Integrität: Wir handeln in allem integer'),
    better: ex(
      l('Honesty: the full price is on the first page. We lose deals to hidden fees.', 'Ehrlichkeit: Der volle Preis steht auf der ersten Seite. Wir verlieren Aufträge an versteckte Gebühren.'),
      l('Craft: we repair what we built, for as long as we exist. Nobody pays for those hours.', 'Handwerk: Wir reparieren, was wir gebaut haben, solange es uns gibt. Diese Stunden zahlt niemand.'),
      l('Independence: we take no commission from anyone. We earn less per client.', 'Unabhängigkeit: Wir nehmen von niemandem Provision. Wir verdienen weniger pro Mandat.'),
    ),
    fields: [
      {
        id: 'values',
        label: l('Our values', 'Unsere Werte'),
        type: 'rows',
        min: 3,
        max: 5,
        minToDecide: 3,
        add: l('Add a value', 'Wert hinzufügen'),
        result: true,
        columns: [
          {
            id: 'name',
            label: l('Value', 'Wert'),
            placeholder: l('a value you circled in 3.2', 'ein Wert, den ihr in 3.2 eingekreist habt'),
            ex: [
              ex(l('Simplicity', 'Einfachheit'), l('Craft', 'Handwerk'), l('Independence', 'Unabhängigkeit')),
              ex(l('Honesty', 'Ehrlichkeit'), l('Honesty', 'Ehrlichkeit'), l('Respect', 'Respekt')),
              ex(l('Trustworthiness', 'Vertrauenswürdigkeit'), l('Punctuality', 'Pünktlichkeit'), l('Discretion', 'Diskretion')),
            ],
          },
          {
            id: 'means',
            label: l('What it stands for', 'Wofür er steht'),
            placeholder: [
              l('You chose {row:name}. What would a customer see you do because of it?', 'Ihr habt {row:name} gewählt. Was würde Kundschaft euch deshalb tun sehen?'),
              l('what it means at your company, as something one could watch you do', 'was er bei euch heißt, als etwas, das man euch tun sehen kann'),
            ],
            ex: [
              ex(l('There is one way to do each thing.', 'Für jede Sache gibt es genau einen Weg.'), l('We repair what we built, for as long as we exist.', 'Wir reparieren, was wir gebaut haben, solange es uns gibt.'), l('We take no commission from anyone.', 'Wir nehmen von niemandem Provision.')),
              ex(l('The full price is on the first page.', 'Der volle Preis steht auf der ersten Seite.'), l('We say when a cheaper way is enough.', 'Wir sagen, wenn es auch billiger geht.'), l('We wait until everyone has spoken.', 'Wir warten, bis alle geredet haben.')),
              ex(l('A person answers within the hour.', 'Binnen einer Stunde antwortet ein Mensch.'), l('We come on the day we said.', 'Wir kommen an dem Tag, den wir genannt haben.'), l('We name no client without asking.', 'Wir nennen keine Mandantschaft ohne zu fragen.')),
            ],
          },
          {
            id: 'costs',
            label: l('What it costs us', 'Was es uns kostet'),
            optional: true,
            placeholder: [
              l('What does {row:name} cost you: money, time, deals you turn down?', 'Was kostet euch {row:name}: Geld, Zeit, Aufträge, die ihr ablehnt?'),
              l('what it costs you, if anything: money, time, deals you turn down', 'was es euch kostet, wenn überhaupt: Geld, Zeit, Aufträge, die ihr ablehnt'),
            ],
            ex: [
              ex(l('We turn down custom features.', 'Wir lehnen Sonderwünsche ab.'), l('Hours nobody pays for.', 'Stunden, die niemand zahlt.'), l('We earn less per client.', 'Wir verdienen weniger pro Mandat.')),
              ex(l('We lose deals to hidden fees.', 'Wir verlieren Aufträge an versteckte Gebühren.'), l('Smaller orders.', 'Kleinere Aufträge.'), l('Projects take longer.', 'Projekte dauern länger.')),
              ex(l('We stop selling when support is full.', 'Wir verkaufen nichts, wenn der Support voll ist.'), l('We take on fewer jobs.', 'Wir nehmen weniger Aufträge an.'), l('Less to show to new clients.', 'Weniger zum Vorzeigen.')),
            ],
          },
        ],
      },
    ],
  },
]
