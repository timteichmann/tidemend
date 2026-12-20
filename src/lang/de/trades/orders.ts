// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** German for the order trades: Lamp Room, Smithy, Bell Tower, Clam Flats, Cider Press and Tide Mill, and a few stray words. */
export const ORDER_TRADES: Record<string, string> = {
  // Lamp Room
  "Lamp Room": "Lampenraum",
  "Evening. Oswin, lamp keeper. Boats are out in the dark bay, and the light must reach every one of them.":
    "Guten Abend. Oswin, Leuchtturmwärter. Draußen in der dunklen Bucht sind Boote, und das Licht muss jedes erreichen.",
  "The beam runs straight from the lamp. Mirrors turn it a quarter. This one sends it off into the night.":
    "Der Strahl läuft geradeaus von der Lampe. Spiegel lenken ihn um eine Vierteldrehung. Dieser hier schickt ihn hinaus in die Nacht.",
  "Tap the mirror on its raft to flip it.": "Tippe den Spiegel auf seinem Floß an, um ihn zu kippen.",
  "Ones set in stone stay put, but this one floats. Flip it to light the last boat.":
    "Die im Stein bleiben, wie sie sind, aber dieser schwimmt. Kipp ihn, um das letzte Boot anzuleuchten.",
  "Glass lets the beam through and sends a copy sideways. Rocks stop it. Boats let it pass and light their lanterns.":
    "Glas lässt den Strahl durch und schickt eine Kopie zur Seite. Felsen halten ihn auf. Boote lassen ihn durch und zünden ihre Laternen an.",
  "Light every boat at once and they all come home. Undo, Restart and Hint are free. Nights pay in ironwork.":
    "Leuchte alle Boote zugleich an, dann kommen alle heim. Zurück, Neustart und Tipp kosten nichts. Nächte zahlen mit Eisenwaren.",
  "Later on, a bell buoy may bob in the bay. Light it along with every boat and it rings: that pays extra. The night is done without it too.":
    "Später schaukelt manchmal eine Glockenboje in der Bucht. Leuchte sie mit allen Booten an, dann läutet sie: Das zahlt extra. Die Nacht gelingt auch ohne sie.",
  "the Kestrel": "die Turmfalke",
  "the Marigold": "die Ringelblume",
  "the Puffin": "der Papageitaucher",
  "the Salty Nell": "die Salzige Nell",
  "the Grey Gull": "die Graue Möwe",
  "the Tern": "die Seeschwalbe",
  "the Periwinkle": "die Strandschnecke",
  "the Dory Mae": "die Dory Mae",
  "the Cormorant": "der Kormoran",
  "the Juniper": "der Wacholder",
  "is coming home at dusk": "kommt in der Dämmerung heim",
  "is out in the fog": "ist draußen im Nebel",
  "needs a light past the rocks": "braucht Licht an den Felsen vorbei",
  "is bringing the catch in": "bringt den Fang herein",
  "is late back from the reef": "ist spät zurück vom Riff",
  "lost sight of the cove": "hat die Bucht aus den Augen verloren",
  "is rowing in with lobster pots": "rudert mit Hummerkörben herein",
  "is looking for the harbour mouth": "sucht die Hafeneinfahrt",
  "Home safe, thank you!": "Sicher daheim, danke!",
  "Every boat sees the light!": "Jedes Boot sieht das Licht!",
  "Tap a mirror to turn it": "Spiegel antippen zum Drehen",
  "A bell buoy! Light it too": "Eine Glockenboje! Leuchte sie mit an",
  "The bell buoy rings!": "Die Glockenboje läutet!",
  "Glass splits the beam in two": "Glas teilt den Strahl in zwei",
  "Light all {n} boats at once": "Leuchte alle {n} Boote zugleich an",
  "Night {n}   Lit {lit}/{all}": "Nacht {n}   Erhellt {lit}/{all}",

  // Smithy
  "Greta. Smith. The storm broke half the cove's chains. Let's forge new ones.":
    "Greta. Schmiedin. Der Sturm hat die Hälfte der Ketten in der Bucht zerrissen. Schmieden wir neue.",
  "Each rivet's number says how many links it holds.": "Die Zahl auf jeder Niete sagt, wie viele Glieder sie hält.",
  "Drag from this rivet towards its neighbour to add a link.": "Zieh von dieser Niete zu ihrem Nachbarn, um ein Glied anzufügen.",
  "A pair can hold two links side by side. Tap the gap between them for the second.":
    "Ein Paar kann zwei Glieder nebeneinander halten. Tippe die Lücke dazwischen an für das zweite.",
  "The 3 wants one more. Drag it down to the 1.": "Die 3 will noch eins. Zieh sie hinunter zur 1.",
  "Two links at most between a pair. Tap again and they come off. Chains run straight, and never cross.":
    "Höchstens zwei Glieder zwischen einem Paar. Tippst du nochmal, gehen sie ab. Ketten laufen gerade und kreuzen sich nie.",
  "Every number right and all the rivets hung together as one piece: done. No guessing needed. Plates pay in ironwork.":
    "Jede Zahl stimmt und alle Nieten hängen als ein Stück zusammen: fertig. Raten ist nie nötig. Platten zahlen mit Eisenwaren.",
  "needs an anchor chain": "braucht eine Ankerkette",
  "wants a new gate hinge": "möchte ein neues Torscharnier",
  "lost the kettle hook": "hat den Kesselhaken verloren",
  "needs hoops for the barrels": "braucht Reifen für die Fässer",
  "wants a chain for the well bucket": "möchte eine Kette für den Brunneneimer",
  "needs mooring chain": "braucht eine Festmacherkette",
  "wants a swing for the orchard": "möchte eine Schaukel für den Obstgarten",
  "needs a crane for the hearth pot": "braucht einen Kesselgalgen für den Herd",
  "wants a lantern bracket": "möchte einen Laternenhalter",
  "needs a chain for the drawbridge": "braucht eine Kette für die Zugbrücke",
  "Chains can't cross": "Ketten dürfen sich nicht kreuzen",
  "Take a link off here": "Hier ein Glied abnehmen",
  "Add a link here": "Hier ein Glied anfügen",
  "Just the thing, thank you!": "Genau das Richtige, danke!",
  "All in one piece!": "Alles aus einem Stück!",
  "Drag from a rivet to link it": "Von einer Niete aus ziehen",
  "Each number counts its links": "Jede Zahl zählt ihre Glieder",
  "Join it all into one piece": "Verbinde alles zu einem Stück",
  "Two links at most, none cross": "Höchstens zwei Glieder, keine Kreuzung",
  "A brass rivet! Lay the last link on it": "Eine Messingniete! Das letzte Glied dorthin",
  "Sealed in brass!": "Mit Messing versiegelt!",
  "A grindstone! Turn its wheel first": "Ein Schleifstein! Sein Rad zuerst drehen",
  "The grindstone turns first!": "Der Schleifstein dreht sich zuerst!",
  "Another wheel beat the grindstone": "Ein anderes Rad war schneller",
  "Sharp saws!": "Scharfe Sägen!",
  "A bee skep! Finish its bed first": "Ein Bienenkorb! Sein Beet zuerst fertig",
  "The bees are humming!": "Die Bienen summen!",
  "Another line was finished first": "Eine andere Reihe war zuerst fertig",
  "Honey from the bees!": "Honig von den Bienen!",
  "The lucky coin is yours!": "Die Glücksmünze gehört dir!",
  "Lucky coin! Play its card before the stock": "Glücksmünze! Ihre Karte vor dem Stapel spielen",
  "The stock was turned: the coin is gone": "Stapel umgedreht: Die Münze ist weg",
  "Lucky coin! Pair its card with the stock": "Glücksmünze! Ihre Karte mit dem Stapel paaren",
  "Paired on the table: the coin is gone": "Auf dem Tisch gepaart: Die Münze ist weg",
  "Lucky coin! Score it in row and column": "Glücksmünze! In Reihe und Spalte punkten",
  "A lucky coin on a card? Pair that card with a turned card from the stock and the coin is yours.":
    "Eine Glücksmünze auf einer Karte? Paare diese Karte mit einer umgedrehten Karte vom Stapel, und die Münze gehört dir.",
  "A lucky coin on a card? Get that card scoring twice, in its row and in its column, and the coin is yours.":
    "Eine Glücksmünze auf einer Karte? Lass diese Karte zweimal punkten, in ihrer Reihe und in ihrer Spalte, und die Münze gehört dir.",
  "Later on, a bee skep may stand by one bed. Finish that bed before any row, column or other bed and the bees bring honey: that pays extra. Undo takes it back.":
    "Später steht manchmal ein Bienenkorb an einem Beet. Mach dieses Beet vor jeder Reihe, Spalte und jedem anderen Beet fertig, dann bringen die Bienen Honig: Das zahlt extra. Zurück nimmt es zurück.",
  "Later on, one wheel may carry a grindstone. Get the water to that wheel before any other and the saws are sharpened: that pays extra. Undo or Restart to try again. The mill runs without it too.":
    "Später trägt manchmal ein Rad einen Schleifstein. Bring das Wasser zu diesem Rad vor allen anderen, dann werden die Sägen geschärft: Das zahlt extra. Mit Zurück oder Neustart noch einmal versuchen. Die Mühle läuft auch ohne.",
  "Later on, a plate may have a brass rivet on a square washer. Make the very last link you lay one on it, and the chain is sealed in brass: that pays extra. The plate is done without it too.":
    "Später hat eine Platte manchmal eine Messingniete auf einer eckigen Scheibe. Leg das allerletzte Glied an sie, dann ist die Kette mit Messing versiegelt: Das zahlt extra. Die Platte gelingt auch ohne sie.",
  "Order {n}   Rivets {done}/{all}": "Auftrag {n}   Nieten {done}/{all}",

  // Bell Tower
  "Oh, hello! I'm Linnet. Nobody remembers how the old peal went. Will you help me find it?":
    "Oh, hallo! Ich bin Linnet. Keiner weiß mehr, wie das alte Geläut ging. Hilfst du mir, es zu finden?",
  "Tap bells to fill the places, then Ring to try your peal. Tap a place to empty it again.":
    "Tippe Glocken an, um die Plätze zu füllen, dann Läuten, um dein Geläut zu probieren. Tippe einen Platz an, um ihn wieder zu leeren.",
  "Each try gets an answer: gold for a right bell in the right place, white for a right bell in the wrong place.":
    "Jeder Versuch bekommt eine Antwort: Gold für eine richtige Glocke am richtigen Platz, Weiß für eine richtige Glocke am falschen Platz.",
  "Let the answers narrow it down. Tries are unlimited, and Hint only tells what the answers already prove. Peals pay in goods.":
    "Lass die Antworten es eingrenzen. Versuche sind unbegrenzt, und Tipp sagt nur, was die Antworten schon beweisen. Geläute zahlen mit Waren.",
  "Later on, find the peal in no more rings than the count at the bottom allows, without a hint, and it's a clean peal: that pays extra.":
    "Später gilt: Findest du das Geläut in nicht mehr Versuchen, als die Zählung unten erlaubt, und ohne Tipp, ist es ein sauberes Geläut. Das zahlt extra.",
  "wants the wedding peal": "möchte das Hochzeitsgeläut",
  "asks for the harvest peal": "bittet um das Erntegeläut",
  "wants the boat-launching peal": "möchte das Geläut zum Stapellauf",
  "asks for the fog peal": "bittet um das Nebelgeläut",
  "wants the peal for the fleet coming home": "möchte das Geläut zur Heimkehr der Flotte",
  "asks for the midsummer peal": "bittet um das Mittsommergeläut",
  "wants the christening peal": "möchte das Taufgeläut",
  "asks for the Sunday peal": "bittet um das Sonntagsgeläut",
  "wants the peal for the fair": "möchte das Geläut zum Jahrmarkt",
  "asks for the old new-year peal": "bittet um das alte Neujahrsgeläut",
  "Ring": "Läuten",
  "Each bell rings once here": "Hier läutet jede Glocke nur einmal",
  "Tap a place to empty it": "Tippe einen Platz an, um ihn zu leeren",
  "Proved: bell {n} goes there": "Bewiesen: Glocke {n} gehört dorthin",
  "Proved: no bell {n} in this peal": "Bewiesen: keine Glocke {n} in diesem Geläut",
  "This peal fits every answer": "Dieses Geläut passt zu jeder Antwort",
  "Fill every place first": "Erst jeden Platz füllen",
  "Already rung that one": "Das wurde schon geläutet",
  "The old peal! Thank you!": "Das alte Geläut! Danke!",
  "Right place": "Richtiger Platz",
  "Wrong place": "Falscher Platz",
  "The old peal, rung true!": "Das alte Geläut, richtig geläutet!",
  "Tap bells, then ring them": "Glocken antippen, dann läuten",
  "A bell may ring twice now": "Jetzt darf eine Glocke zweimal läuten",
  "Find the old peal": "Finde das alte Geläut",
  "Peal {n}   Rings {rings}": "Geläut {n}   Versuche {rings}",
  "Peal {n}   Rings {rings} of {par}": "Geläut {n}   Versuche {rings} von {par}",
  "A clean peal!": "Ein sauberes Geläut!",

  // Clam Flats
  "Ahoy! I'm Wenna. When the tide's out, the flats are full of clams, if you know where to dig.":
    "Ahoi! Ich bin Wenna. Bei Ebbe ist das Watt voller Muscheln, wenn man weiß, wo man graben muss.",
  "Tap sand to dig it. A dug hole shows how many clams hide in the eight squares around it.":
    "Tippe Sand an, um zu graben. Ein gegrabenes Loch zeigt, wie viele Muscheln in den acht Feldern ringsum stecken.",
  "Mark a clam with the flag, or hold a square. Tap a number whose clams are all marked to dig round it.":
    "Markiere eine Muschel mit der Fahne oder halte ein Feld gedrückt. Tippe eine Zahl an, deren Muscheln alle markiert sind, um rundherum zu graben.",
  "Dig every empty square to fill the order. Dig into a clam and it gets away, so the order pays a bit less.":
    "Grab jedes leere Feld auf, um den Auftrag zu erfüllen. Gräbst du eine Muschel an, entwischt sie, und der Auftrag zahlt etwas weniger.",
  "You never need to guess: Hint shows a square the numbers already prove. Clams pay in fish. A pearl on the order? Let no clam get away and it's yours.":
    "Raten musst du nie: Tipp zeigt ein Feld, das die Zahlen schon beweisen. Muscheln zahlen mit Fisch. Eine Perle auf dem Auftrag? Lass keine Muschel entwischen, dann gehört sie dir.",
  "wants clams for a chowder": "möchte Muscheln für eine Suppe",
  "asks for a bucket of cockles": "bittet um einen Eimer Herzmuscheln",
  "wants bait for the long lines": "möchte Köder für die Langleinen",
  "asks for clams to steam with herbs": "bittet um Muscheln zum Dämpfen mit Kräutern",
  "wants a supper for the whole crew": "möchte ein Abendessen für die ganze Mannschaft",
  "asks for clams for the fish pie": "bittet um Muscheln für die Fischpastete",
  "wants a pail for the beach fire": "möchte einen Eimer fürs Strandfeuer",
  "asks for clams for the harvest feast": "bittet um Muscheln fürs Erntefest",
  "wants a few for the sick cat": "möchte ein paar für die kranke Katze",
  "asks for the biggest razor clams": "bittet um die größten Schwertmuscheln",
  "wants clams for the Sunday broth": "möchte Muscheln für die Sonntagsbrühe",
  "Tap sand to dig": "Tippe Sand an, um zu graben",
  "Tap sand to mark a clam": "Tippe Sand an, um eine Muschel zu markieren",
  "Take the mark off first": "Nimm erst die Markierung weg",
  "A clam got away!": "Eine Muschel ist entwischt!",
  "A clam got away, and the pearl with it": "Eine Muschel ist entwischt, mit ihr die Perle",
  "A pearl! Let no clam get away": "Eine Perle! Lass keine Muschel entwischen",
  "A pearl!": "Eine Perle!",
  "That mark is on empty sand": "Diese Markierung liegt auf leerem Sand",
  "Proved: a clam under there": "Bewiesen: Da liegt eine Muschel",
  "Proved: empty sand there": "Bewiesen: Dort ist leerer Sand",
  "Dig": "Grab",
  "Mark": "Fahne",
  "A fine haul! Thank you!": "Ein feiner Fang! Danke!",
  "The tide comes in": "Die Flut kommt",
  "Tap sand to dig, hold to mark": "Tippen: graben, halten: markieren",
  "Clams left {n}": "Muscheln übrig {n}",
  "Got away {n}": "Entwischt {n}",

  // Cider Press
  "Well met! I'm Jory. Every crate of apples in this cellar wants to go on a bed of the press.":
    "Schön, dich zu sehen! Ich bin Jory. Jede Apfelkiste in diesem Keller will auf ein Bett der Presse.",
  "Thistle, my hedgehog, does the pushing. Tap the floor and she trots there. Tap a crate beside her, or swipe, to push it one square.":
    "Distel, mein Igel, schiebt. Tippe auf den Boden, und sie trippelt hin. Tippe eine Kiste neben ihr an oder wische, um sie ein Feld zu schieben.",
  "Crates only ever go forward: you can't pull them back out of a corner. Undo takes back a move, as often as you like.":
    "Kisten gehen nur vorwärts: Aus einer Ecke kannst du sie nicht zurückziehen. Zurück nimmt einen Zug zurück, so oft du willst.",
  "Restart puts everything back. Hint shows the next push of a shortest way. Pressed apples pay in fruit.":
    "Neustart stellt alles zurück. Tipp zeigt den nächsten Schub eines kürzesten Wegs. Gepresste Äpfel zahlen mit Obst.",
  "Later on, there may be a crate of russets with a tag on it. They have no bed: push them down the hatch for extra fruit, before the last crate goes onto its bed. Or leave them be.":
    "Später steht manchmal eine Kiste Renetten mit Anhänger da. Sie hat kein Bett: Schieb sie durch die Luke, das gibt extra Obst, aber bevor die letzte Kiste auf ihr Bett kommt. Oder lass sie stehen.",
  "wants a cask for the harvest supper": "möchte ein Fass fürs Erntemahl",
  "asks for sweet cider for the fair": "bittet um süßen Most für den Jahrmarkt",
  "wants a jug for the wedding": "möchte einen Krug für die Hochzeit",
  "asks for apple juice for the children": "bittet um Apfelsaft für die Kinder",
  "wants a barrel for the tavern": "möchte ein Fass für die Schenke",
  "asks for cider for the long voyage": "bittet um Most für die lange Reise",
  "wants a flagon for the dance": "möchte eine Kanne für den Tanz",
  "asks for the first pressing": "bittet um die erste Pressung",
  "wants apples pressed for jelly": "möchte Äpfel gepresst für Gelee",
  "asks for mulled cider for winter": "bittet um Glühmost für den Winter",
  "Stand next to a crate to push it": "Stell dich neben eine Kiste, um sie zu schieben",
  "No way through there": "Da geht es nicht durch",
  "A crate is stuck: undo a few moves": "Eine Kiste steckt fest: nimm ein paar Züge zurück",
  "Back to the start. Undo takes it back": "Zurück zum Anfang. Zurück macht es rückgängig",
  "Push this crate the way of the arrow": "Schieb diese Kiste in Pfeilrichtung",
  "Sweet as summer! Thank you!": "Süß wie der Sommer! Danke!",
  "Pressed! The cider runs": "Gepresst! Der Most läuft",
  "Push every crate onto a bed": "Schieb jede Kiste auf ein Bett",
  "Russets? Push them down the hatch": "Renetten? Schieb sie durch die Luke",
  "Russets for the cellar!": "Renetten für den Keller!",
  "Crates to go {n}   Pushes {pushes}": "Kisten übrig {n}   Schübe {pushes}",

  // Tide Mill
  "Mind the step, it's slippery. I'm Ansel. The flood tide fills my pond, and at the ebb it turns the wheels that drive the saws.":
    "Vorsicht, die Stufe ist glatt. Ich bin Ansel. Die Flut füllt meinen Teich, und bei Ebbe dreht sie die Räder, die die Sägen treiben.",
  "Tap a flume to turn it a quarter round. The water runs from the sluice along every flume whose ends meet.":
    "Tippe eine Rinne an, um sie eine Vierteldrehung zu drehen. Das Wasser läuft vom Siel durch jede Rinne, deren Enden sich treffen.",
  "Get it to every flume and every wheel, with no end left open to spill. Hold a flume to pin it so it can't turn.":
    "Bring es zu jeder Rinne und jedem Rad, ohne offenes Ende, aus dem es läuft. Halte eine Rinne gedrückt, um sie festzustecken.",
  "Iron-nailed flumes are already right. Undo and Restart are free, and Hint sets one flume right. Sawn boards pay in timber.":
    "Mit Eisen genagelte Rinnen stimmen schon. Zurück und Neustart kosten nichts, und Tipp richtet eine Rinne aus. Gesägte Bretter zahlen mit Holz.",
  "wants planks for a jetty": "möchte Planken für einen Anleger",
  "asks for boards for a roof": "bittet um Bretter für ein Dach",
  "wants a keel for a dinghy": "möchte einen Kiel für ein Beiboot",
  "asks for barrel staves": "bittet um Fassdauben",
  "wants beams for the barn": "möchte Balken für die Scheune",
  "asks for laths for a coop": "bittet um Latten für einen Stall",
  "wants posts for a fence": "möchte Pfosten für einen Zaun",
  "asks for oars for the gig": "bittet um Ruder für das Gig",
  "wants shelves for a shop": "möchte Regale für einen Laden",
  "asks for a new mast": "bittet um einen neuen Mast",
  "That one's nailed down": "Die ist festgenagelt",
  "Pinned: hold it to unpin": "Festgesteckt: halten zum Lösen",
  "Pinned: it won't turn now": "Festgesteckt: dreht sich jetzt nicht",
  "Unpinned": "Gelöst",
  "That one was pinned wrong: set right": "Die war falsch festgesteckt: ausgerichtet",
  "Set right and pinned": "Ausgerichtet und festgesteckt",
  "Fine straight boards! Thank you!": "Schöne gerade Bretter! Danke!",
  "The saws are singing!": "Die Sägen singen!",
  "Tap a flume to turn it": "Tippe eine Rinne an, um sie zu drehen",
  "Wheels {n}/{all}   Spilling {spills}": "Räder {n}/{all}   Lecks {spills}",
  "Wheels turning {n}/{all}": "Räder drehen sich {n}/{all}",

  // Stray words
  "Sold!": "Verkauft!",
  "Open!": "Offen!",
  "This square doesn't belong": "Dieses Feld gehört nicht dazu",
  "Row {n} decides this one": "Zeile {n} entscheidet das",
  "Column {n} decides this one": "Spalte {n} entscheidet das",
  "Crack!": "Knack!",
  "Scraped clean!": "Sauber gekratzt!",
  "Barnacles!": "Seepocken!",
  "Washed in!": "Angespült!",
  "Rare find!": "Seltener Fund!",
  "Drag boats to free the gold barge": "Zieh Boote, um den Goldkahn zu befreien",
  "A log raft! Float it to the slipway": "Ein Floß! Bring es zur Helling",
  "The logs are landed!": "Die Stämme sind an Land!",
};
