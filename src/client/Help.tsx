import { useEffect } from 'react';

const HELP_TOPICS = [
  { topic: 'ablauf', label: 'Ablauf' },
  { topic: 'werkzeuge', label: 'Werkzeuge' },
  { topic: 'gesten', label: 'Gesten & Navigation' },
  { topic: 'kuerzel', label: 'Tastatur' },
  { topic: 'oberflaechen', label: 'Wandoberflächen' },
  { topic: 'raumsicht', label: 'Raumsicht' },
  { topic: 'bestand', label: 'Bestand' },
  { topic: 'designer', label: 'Bühnentechnik' },
] as const;

function sectionId(topic: string) {
  return `hilfe-${topic}`;
}

/** Online help for crews: tools, shortcuts, gestures, wall surfaces. */
export function Help({ topic }: { topic?: string }) {
  useEffect(() => {
    if (!topic) return;
    const target = document.getElementById(sectionId(topic));
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [topic]);

  return <article className="help-page" aria-labelledby="help-title">
    <header className="help-hero">
      <p className="eyebrow">ONLINE-HILFE</p>
      <h1 id="help-title">Bedienung von StageHarbour</h1>
      <p className="lead">Kurzüberblick zu Werkzeugen, Mausgesten, Tastaturkürzeln und Wandoberflächen.
        Maße sind immer Millimeter.</p>
    </header>

    <nav className="help-toc" aria-label="Inhalt">
      {HELP_TOPICS.map(item =>
        <a key={item.topic} href={`#/hilfe/${item.topic}`}>{item.label}</a>)}
    </nav>

    <section id="hilfe-ablauf">
      <h2>Ablauf</h2>
      <ol>
        <li><strong>Spielstätte</strong> anlegen oder wählen: Umriss, feste Wände, Podeste, Überbauung.</li>
        <li><strong>Produktion / Bühnenbild</strong> öffnen: bewegliche Wände und Requisiten auf dem Grundriss platzieren.</li>
        <li>In den <strong>Eigenschaften</strong> Maße übernehmen (Übernehmen), in der <strong>Raumsicht</strong> prüfen.</li>
        <li>Unter <strong>Datei → PDF gestalten</strong> öffnet sich das Dokumentstudio mit fertig zusammengestellten Seiten. Zweck und Inhalt anpassen, Seiten ordnen oder ein Layout ergänzen. In der Druckvorschau prüfen und das PDF exportieren; der Entwurf wird automatisch gespeichert.</li>
        <li>Für Lichtplanung und Visualisierung: <strong>Datei → Export als glTF</strong> (.glb, ein 3D-Modell in Metern) oder <strong>Export als MVR</strong> (My Virtual Rig nach DIN SPEC 15801, Millimeter) lädt das gespeicherte Bühnenbild samt Spielstätte herunter; Leuchten (GDTF) und Oberflächenbilder sind nicht enthalten.</li>
      </ol>
      <p className="muted">Der Status neben dem Bühnenbildnamen zeigt „Gespeichert“ oder Konflikte. Entwürfe mit offenen Änderungen blockieren das Verlassen des Bühnenbilds.</p>
    </section>

    <section id="hilfe-werkzeuge">
      <h2>Werkzeuge</h2>
      <p>Bühnenbild und Spielstätte starten mit einem großen Grundriss. Oben wechseln Sie zwischen
        <strong> Grundriss</strong>, <strong>Raumansicht</strong> und auf größeren Bildschirmen <strong>2D + 3D</strong>.
        Rechts öffnen Sie <strong>Details</strong> (Eigenschaften), <strong>Bibliothek</strong>, <strong>Licht</strong> oder <strong>Anzeige</strong>.
        Es ist jeweils eine Seitenleiste geöffnet; Eingaben bleiben beim Wechsel erhalten.
        <strong> Anheften</strong> hält die Bibliothek nach dem Platzieren geöffnet. Ansicht und Seitenleiste werden für den nächsten Besuch gemerkt.</p>
      <h3>Bühnenbild</h3>
      <ul>
        <li><strong>Wand / Stütze</strong> — links in der Werkzeugleiste; weitere Platzhalter unter <strong>Einfügen</strong>. Klick im Grundriss setzt das Objekt.</li>
        <li><strong>Auswahl</strong> — Klick wählt; Ziehen auf dem Boden umschließt (nur vollständig enthaltene Objekte).</li>
        <li><strong>Shift+Klick</strong> — zur Mehrfachauswahl hinzufügen oder entfernen.</li>
        <li><strong>Gruppieren</strong> — ausgewählte Teile drehen und verschieben um einen gemeinsamen Drehpunkt.</li>
        <li><strong>Ausschnitte</strong> — an Wänden ohne Wandtyp zeichnen oder in den Eigenschaften bearbeiten.</li>
        <li><strong>Kabel</strong> — Polylinie zeichnen (Enter/Doppelklick beendet); Anklicken wählt; nochmal auf die Linie klicken fügt einen Zwischenpunkt ein; Zwischenpunkt + Entf entfernt ihn; Entf ohne Punktwahl löscht den Weg.</li>
      </ul>
      <p>Im Bühnenbildeditor finden Sie Dokumente für Regie/Probe, Darstellende und Aufbau/Technik unter <strong>Datei</strong>,
        Kopieren und Gruppieren unter <strong>Bearbeiten</strong> und weitere Objekte unter <strong>Einfügen</strong>.
        Der Bühnenbildname öffnet das Menü zum Umbenennen und Bearbeiten der Spielstätte.
        <strong> Auswahl</strong> links beendet das Platzieren; die Werkzeughinweise stehen unten.</p>
      <h3>Spielstätte</h3>
      <ul>
        <li><strong>Eckpunkt / Kante</strong> — Umriss verfeinern oder parallel verschieben.</li>
        <li><strong>Feste Wand</strong> — zwei Punkte, 15°-Winkel; optional Wandtyp oder gezeichneter Ausschnitt.</li>
        <li><strong>Podest, Treppe, Stuhl, …</strong> — feste Einrichtungen der Halle.</li>
        <li><strong>Traverse / Molton / Lüftung / Notausgang</strong> — zeichnen oder setzen; Speichern legt eine neue Spielstättenfassung an.</li>
      </ul>
    </section>

    <section id="hilfe-gesten">
      <h2>Gesten &amp; Navigation</h2>
      <ul>
        <li><strong>Verschieben</strong> — Objekt ziehen; Mittelklick oder Zwei-Finger-Scroll verschiebt den Ausschnitt.</li>
        <li><strong>Zoomen</strong> — Pinch oder Strg/Cmd+Scroll; Raster 1&nbsp;m / 50&nbsp;cm.</li>
        <li><strong>Drehen</strong> — orange ↻-Griff am ausgewählten Objekt.</li>
        <li><strong>Einrasten</strong> — Vorderseite bei ⅓·½·⅔, Stirnseiten, Mittellinie, 15°-Winkel; <kbd>Alt</kbd> umgeht das Einrasten.</li>
        <li><strong>Platzieren abbrechen</strong> — Escape oder Klick in freien Raum (auch in der Raumsicht).</li>
        <li><strong>Überschneidungen</strong> — erscheinen rot auf dem Grundriss.</li>
      </ul>
    </section>

    <section id="hilfe-kuerzel">
      <h2>Tastatur</h2>
      <table className="help-keys">
        <thead><tr><th>Taste</th><th>Wirkung</th></tr></thead>
        <tbody>
          <tr><td><kbd>Escape</kbd></td><td>Platzieren / Ziehen abbrechen oder Auswahl aufheben</td></tr>
          <tr><td><kbd>Entf</kbd> / <kbd>Backspace</kbd></td><td>Auswahl löschen</td></tr>
          <tr><td><kbd>Strg</kbd>/<kbd>Cmd</kbd>+<kbd>Z</kbd></td><td>Rückgängig</td></tr>
          <tr><td><kbd>Strg</kbd>/<kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd> oder <kbd>Y</kbd></td><td>Wiederholen</td></tr>
          <tr><td><kbd>Strg</kbd>/<kbd>Cmd</kbd>+<kbd>C</kbd> / <kbd>X</kbd> / <kbd>V</kbd></td><td>Kopieren / Ausschneiden / Einfügen (Kopie hängt am Zeiger)</td></tr>
          <tr><td><kbd>Strg</kbd>/<kbd>Cmd</kbd>+<kbd>S</kbd></td><td>Speichern anstoßen (wo vorgesehen)</td></tr>
          <tr><td><kbd>Alt</kbd> (während Ziehen)</td><td>Einrasten vorübergehend aus</td></tr>
        </tbody>
      </table>
      <p className="muted">In Eingabefeldern greifen die Systemkürzel der Felder; Editor-Befehle sind dort deaktiviert.</p>
    </section>

    <section id="hilfe-oberflaechen">
      <h2>Wandoberflächen</h2>
      <p>Unter <strong>Oberflächen</strong> in den Eigenschaften einer Wand (Bühnenbild oder feste Spielstättenwand):</p>
      <ul>
        <li><strong>Alle Seiten gleich</strong> (Standard) — ein Material für Vorderseite, Rückseite und Kante.</li>
        <li><strong>Pro Seite</strong> — Vorderseite / Rückseite / Kante getrennt; optional <strong>Zwei Streifen</strong> (Teilungshöhe von unten, Standard 1200&nbsp;mm).</li>
        <li><strong>RAL-Wandfarbe</strong> — matte Theaterfarbe aus den Swatches.</li>
        <li><strong>Bibliothek</strong> — Holz, Stoff, Stein, … aus der Materialbibliothek (ohne flache Farb-Presets). Die Texturen stammen aus der öffentlichen Bibliothek von Pascal und werden von deren Servern geladen.</li>
        <li><strong>Mustermaß</strong> — ungefähre Kachelbreite auf der Fläche in mm.</li>
        <li><strong>Faserrichtung</strong> — 0° / 90° / 180° / 270° für Maserung und Muster.</li>
      </ul>
      <p>Beurteilen Sie Materialien in der <strong>erweiterten Raumsicht</strong> (beleuchtet). Die einfache Darstellung und der Grundriss zeigen nur Hinweise.</p>
      <p className="muted">Ältere Pläne mit „finish“ oder RAL-Feldern werden beim Laden automatisch in Oberflächen übernommen.</p>
    </section>

    <section id="hilfe-raumsicht">
      <h2>Raumsicht</h2>
      <p>Unter <strong>Licht</strong> rechts finden Sie Grundlicht und Lichtlooks.
        Das <strong>Lichtpult</strong> öffnen Sie in der Raumsicht-Toolbar — es erscheint unter der 3D-Ansicht
        (Master, Grundlicht, Blackout, Fader je Scheinwerfer; Look laden/speichern).
        Unter <strong>Anzeige</strong> schalten Sie Beschriftungen, Traversen und Scheinwerfer ein oder aus, wählen die Umgebung und schalten die hohe Renderqualität zu.</p>
      <ul>
        <li>Ansichten: Von oben, vorne, Seite, Publikum, Umlauf — und Bühne einpassen.</li>
        <li><strong>Erweiterte Darstellung</strong> zeigt Texturen und Materialeigenschaften; dort wirken Oberflächen. Die <strong>einfache Darstellung</strong> zeichnet nur Farbflächen ohne Texturen und Schatten und ist am schnellsten.</li>
        <li><strong>Hohe Renderqualität</strong> (nur in der erweiterten Darstellung) ergänzt weiche Schatten des Hauptlichts und rechnet auf hochauflösenden Bildschirmen schärfer. Das kostet Rechenleistung.</li>
        <li>Klick in freien Raum hebt die Auswahl auf (wie im Grundriss).</li>
      </ul>
    </section>

    <section id="hilfe-bestand">
      <h2>Bestand</h2>
      <p>Unter <strong>Bestand</strong> verwalten Sie den <strong>Plattenbestand</strong> und katalogisierte <strong>Wandtypen</strong>
        (inkl. Tür und Fenster) ohne ein Bühnenbild zu öffnen. Die Objektbibliothek bleibt der Ort zum Platzieren und Entwerfen.</p>
      <ul>
        <li><strong>Bühnenbild zuerst</strong> — Bühnenbild frei anlegen; Platten müssen nicht vorher im Bestand existieren.</li>
        <li><strong>Zuweisung später</strong> — physische Platten weisen Sie im Bühnenbild an Wände zu, nicht im Bestand.</li>
        <li><strong>Kopie gehört dem Bühnenbild</strong> — beim Kopieren/Übernehmen in eine andere Spielstätte werden Platten-IDs gelöscht
          (clone-and-own). Es gibt keine Live-Synchronisation mit einem Master-Layout.</li>
        <li><strong>Oberflächen</strong> bleiben am Wand-Inspektor (Materialbibliothek/RAL), nicht im Bestand.</li>
      </ul>
      <p className="muted">Einmalige Wandtypen dürfen weiter nur im Bühnenbild existieren; Bestand speichert die Katalogtypen für Platten.</p>
    </section>

    <section id="hilfe-designer">
      <h2>Bühnentechnik</h2>
      <p>Unter <strong>Bühnentechnik</strong> entwerfen Sie parametrische Bauteile wie Stützdreiecke, Bühnenelemente oder Tische.
        Maße stehen als <strong>Parameter</strong> bereit; Körper, Verbinder und Zubehör beschreiben Sie mit Formeln wie <code>H - 28</code>.</p>
      <ul>
        <li><strong>Bibliothek</strong> — links öffnen, suchen, als Favorit markieren, archivieren, duplizieren. Die <strong>Beispielbibliothek</strong>
          liefert fertige Bauteile; mit <strong>Als Kopie anlegen</strong> entsteht eine eigene Fassung.</li>
        <li><strong>Aufbau</strong> — Körper (Platte, Profil, Quader), Unterbauteile, Verbinder und Zubehör links hinzufügen, ordnen und wählen.
          Ein Klick auf einen Körper in einer Ansicht wählt ihn ebenfalls.</li>
        <li><strong>Löcher</strong> — Vieleck oder Rechteck auf die Platte zeichnen, dann mit Drücken/Ziehen nach hinten durch die Platte ziehen. Der Umriss allein ist noch kein Loch.</li>
        <li><strong>Formeln</strong> — neben jedem Feld steht der aktuelle Wert oder die Fehlermeldung mit der Stelle des Fehlers.
          Wiederholte Körper verwenden die Zähler <code>i</code>, <code>j</code>, <code>k</code>.</li>
        <li><strong>Vorschau</strong> — 3D-Ansicht sowie Draufsicht (Publikum unten), Vorderansicht (aus dem Publikum) und Seitenansicht.
          Die Varianten- und Vorschauwerte ändern nur die Anzeige, nicht das Bauteil.</li>
        <li><strong>Zuschnittliste und Gewicht</strong> — werden mit jeder Änderung neu berechnet. Fehler in der Prüfung verhindern das Speichern.</li>
        <li><strong>Revisionen</strong> — jedes Speichern legt eine neue Revision an; Bühnenbilder behalten die Revision, die sie verwenden.
          Hat jemand anderes inzwischen gespeichert, laden Sie die neueste Revision neu.</li>
        <li><strong>Austausch</strong> — Exportieren lädt eine <code>.stageharbour-parts.json</code>-Datei herunter; Importieren legt neue Bauteile an
          oder ergänzt bekannte um eine Revision und zeigt einen Bericht.</li>
      </ul>
      <p className="muted">Mit der Rolle Ansicht lassen sich Bauteile ansehen und exportieren, aber nicht ändern.</p>
    </section>

    <p className="help-footer muted">Kurzhilfe im Editor: Schaltfläche <strong>Bedienung</strong> in der Statusleiste · diese Seite jederzeit unter Hilfe im Arbeitsbereich.</p>
  </article>;
}
