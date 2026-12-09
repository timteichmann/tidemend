// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** German for the town: letters, building sheets, the notice board and the logbook. */
export const TOWN: Record<string, string> = {
  // Auntie Marrow's letters
  "A letter": "Ein Brief",
  "from Auntie Marrow": "von Tante Marrow",
  "Welcome to {town}! Our old trades have gone quiet, but the cove still has a kind heart. Start at the Workshop: fill the neighbours' requests, then spend what you earn to mend the town, one building at a time. There is no rush.":
    "Willkommen in {town}! Unsere alten Handwerke sind verstummt, aber die Bucht hat noch immer ein gutes Herz. Fang in der Werkstatt an: Erfülle die Wünsche der Nachbarn und flicke mit dem Lohn die Stadt, ein Haus nach dem anderen. Es eilt nicht.",
  "The cove is waking up! The neighbours have pinned bigger plans to the notice board by the Workshop. Each one needs a bit of everything, so bring what you can, a little at a time. Short of something? Traders at the board swap goods, at a price.":
    "Die Bucht erwacht! Die Nachbarn haben größere Pläne ans Schwarze Brett bei der Werkstatt gehängt. Jeder braucht ein bisschen von allem, also bring, was du kannst, nach und nach. Fehlt dir etwas? Händler am Brett tauschen Waren, gegen einen Aufpreis.",
  "Let's begin": "Los geht's",
  "To the board": "Zum Brett",
  "Lovely": "Schön",

  // Building sheets
  "Needs mending": "Muss geflickt werden",
  "Mend with any one of:": "Flicken mit einem davon:",
  "Mend": "Flicken",
  "Opens: {trade} ({kind})": "Öffnet: {trade} ({kind})",
  "Open {trade}": "{trade} öffnen",
  "Stage {stage} of {stages}": "Stufe {stage} von {stages}",
  "Give": "Geben",
  "Play": "Spielen",
  "Upgrade": "Ausbauen",
  "Upgrade: harder puzzles, more pay": "Ausbau: schwerere Rätsel, mehr Lohn",
  "Fully upgraded": "Voll ausgebaut",
  "The hardest {kind} puzzles": "Die schwersten Rätsel: {kind}",
  "and the best pay in the cove": "und der beste Lohn der Bucht",
  "Tide puzzle solved. More tomorrow.": "Gezeitenrätsel gelöst. Morgen mehr.",
  "Tide puzzle: pays double": "Gezeitenrätsel: doppelter Lohn",

  // Toasts
  "{name} restored!": "{name} geflickt!",
  "New trade: {trade}": "Neues Handwerk: {trade}",
  "{name}: stage {stage}!": "{name}: Stufe {stage}!",
  "Harder puzzles, bigger pay": "Schwerere Rätsel, mehr Lohn",
  "{name} built!": "{name} gebaut!",
  "Cove Festival {n}!": "Buchtfest {n}!",
  "Next crate tomorrow": "Die nächste Kiste kommt morgen",
  "The Tidemend brought a crate!": "Die Tidemend hat eine Kiste gebracht!",
  "The Tidemend brought {n} crates!": "Die Tidemend hat {n} Kisten gebracht!",
  "{name}: Thank you!": "{name}: Danke!",
  "{pay}, and a heart": "{pay} und ein Herz",
  "Perk: {perk}": "Vorteil: {perk}",
  "The whole cove danced on the lanes until late. The next festival will be grander still.":
    "Die ganze Bucht tanzte bis spät auf den Wegen. Das nächste Fest wird noch prächtiger.",

  // The notice board
  "Logbook": "Logbuch",
  "Works": "Werke",
  "Exchange": "Tausch",
  "board::Give": "Gib",
  "Give all": "Alles geben",
  "Swap": "Tauschen",
  "Get": "Bekommen",
  "Cove Festival {n}": "Buchtfest {n}",
  "Festivals": "Feste",
  "Lanterns, music and dancing on the lanes. Each festival is grander than the last.":
    "Laternen, Musik und Tanz auf den Wegen. Jedes Fest ist prächtiger als das letzte.",
  "Perk: {perk} Exchange {n} for 1.": "Vorteil: {perk} Tausch {n} gegen 1.",
  "Held so far: {n}": "Bisher gefeiert: {n}",
  "Ready!": "Fertig!",
  "Traders swap {n} for 1": "Händler tauschen {n} gegen 1",
  "Every Cove Work brings more boats and better prices.": "Jedes Buchtwerk bringt mehr Boote und bessere Preise.",
  "The boats behind the breakwater trade fairly.": "Die Boote hinter dem Wellenbrecher handeln fair.",

  // The logbook
  "Keepsakes": "Funde",
  "Friends": "Freunde",
  "Tides": "Tiden",
  "Finds": "Schätze",
  "Heirlooms: {n} of {all}": "Erbstücke: {n} von {all}",
  "Old emblems of the cove's guilds turn up now and then in the Sail Loft and the Wool Croft, and mended nets bring up all sorts. Tap one to see it.": "Alte Zeichen der Zünfte der Bucht tauchen ab und zu im Segelboden und in der Wollkate auf, und geflickte Netze bringen allerlei herauf. Tippe eins an, um es zu sehen.",
  "From the trades": "Aus den Gewerken",
  "Golden apples picked: {n}": "Goldene Äpfel gepflückt: {n}",
  "Drops of moonwater bottled: {n}": "Tropfen Mondwasser abgefüllt: {n}",
  "Crates of russets sent down: {n}": "Kisten Renetten hinuntergeschickt: {n}",
  "Pearls found: {n}": "Perlen gefunden: {n}",
  "Clean peals rung: {n}": "Saubere Geläute: {n}",
  "Cherry tarts baked golden: {n}": "Kirschtarten golden gebacken: {n}",
  "Bell buoys lit: {n}": "Glockenbojen angeleuchtet: {n}",
  "Tidy stalls: {n}": "Ordentliche Stände: {n}",
  "Log rafts landed: {n}": "Flöße angelandet: {n}",
  "Chains sealed in brass: {n}": "Ketten mit Messing versiegelt: {n}",
  "Saws sharpened: {n}": "Sägen geschärft: {n}",
  "Fruit barges in first: {n}": "Obstkähne als Erste da: {n}",
  "Jars of honey: {n}": "Gläser Honig: {n}",
  "Lucky coins won: {n}": "Glücksmünzen gewonnen: {n}",
  "Catch log: {n} of {all}": "Fangbuch: {n} von {all}",
  "A new heirloom for the logbook!": "Ein neues Erbstück fürs Logbuch!",
  "An heirloom of the cove!": "Ein Erbstück der Bucht!",
  "the lamplighters' lantern": "die Laterne der Lampenanzünder",
  "the coopers' barrel": "das Fass der Böttcher",
  "the ringers' bell": "die Glocke der Läuter",
  "the weavers' cross": "das Kreuz der Weber",
  "the net menders' fish": "der Fisch der Netzflicker",
  "the shipwrights' compass rose": "die Windrose der Schiffbauer",
  "the old harbour seal": "das alte Hafensiegel",
  "the cove's crest": "das Wappen der Bucht",
  "the first lighthouse": "der erste Leuchtturm",
  "Later on, now and then an old guild emblem of the cove comes in to stitch. Each one pays extra, and goes into the logbook on the notice board.": "Später kommt ab und zu ein altes Zunftzeichen der Bucht zum Sticken. Jedes zahlt extra und kommt ins Logbuch am Schwarzen Brett.",
  "Later on, an old guild pattern of the cove turns up now and then. Each one pays extra, dear, and goes into the logbook on the notice board.": "Später taucht ab und zu ein altes Zunftmuster der Bucht auf. Jedes zahlt extra, Liebes, und kommt ins Logbuch am Schwarzen Brett.",
  "Found {n} of {all}": "{n} von {all} gefunden",
  "The tide leaves new finds on the beach every day. Tap one to pick it up.":
    "Die Flut lässt jeden Tag neue Funde am Strand. Tippe einen an, um ihn aufzuheben.",
  "Not found yet": "Noch nicht gefunden",
  "Washes up in {season}": "Wird im {season} angespült",
  "Found once": "Einmal gefunden",
  "Found {n} times": "{n}-mal gefunden",
  "Hearts of friendship, from favours": "Freundschaftsherzen, durch Gefallen",
  "{n} more to meet": "Noch {n} kennenzulernen",
  "Today: spring tide": "Heute: Springtide",
  "Today: neap tide": "Heute: Nipptide",
  "Around new and full moon the sea goes out furthest. The beach has more finds, and rarer ones.":
    "Um Neu- und Vollmond zieht sich das Meer am weitesten zurück. Am Strand gibt es mehr Funde, und seltenere.",
  "The tide turns gently today. Spring tides come around new and full moon.":
    "Die Tide wechselt heute sanft. Springtiden kommen um Neu- und Vollmond.",
  "Tide puzzle": "Gezeitenrätsel",
  "The tide puzzle comes once a second trade is open.": "Das Gezeitenrätsel kommt, sobald ein zweites Handwerk offen ist.",
  "Solved today, at the {trade}. The next comes tomorrow.": "Heute gelöst ({trade}). Das nächste kommt morgen.",
  "Today at the {trade}. Look for the wave over its sign: it pays double.":
    "Heute: {trade}. Achte auf die Welle über dem Schild: doppelter Lohn.",
  "Stamps: {n}": "Stempel: {n}",

  // Keepsakes found
  "New keepsake!": "Neuer Fund!",
  "The tide brings more every day.": "Die Flut bringt jeden Tag mehr.",
  "{name}: +{n} of everything": "{name}: +{n} von allem",

  // The keepers' introductions
  "Next": "Weiter",
  "Let's go": "Los geht's",
};
