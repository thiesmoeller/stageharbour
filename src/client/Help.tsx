import { useEffect } from 'react';
import { HelpEnglish } from './HelpEnglish.js';
import { useLocale } from './i18n.js';

const HELP_TOPICS = [
  { topic: 'ablauf', english: 'Workflow', german: 'Ablauf' },
  { topic: 'schedule', english: 'Team schedule', german: 'Teamkalender' },
  { topic: 'werkzeuge', english: 'Tools', german: 'Werkzeuge' },
  { topic: 'gesten', english: 'Gestures and navigation', german: 'Gesten & Navigation' },
  { topic: 'kuerzel', english: 'Keyboard shortcuts', german: 'Tastatur' },
  { topic: 'oberflaechen', english: 'Wall finishes', german: 'Wandoberflächen' },
  { topic: 'raumsicht', english: '3D view', german: 'Raumsicht' },
  { topic: 'bestand', english: 'Inventory', german: 'Bestand' },
  { topic: 'designer', english: 'Parts designer', german: 'Bühnentechnik' },
  { topic: 'crew', english: 'Crew view', german: 'Crew-Ansicht' },
  { topic: 'installation', english: 'Installation', german: 'Installation' },
] as const;

function sectionId(topic: string) {
  return `hilfe-${topic}`;
}

/** Online help for crews: tools, shortcuts, gestures, wall surfaces. */
export function Help({ topic }: { topic?: string }) {
  const { language, t } = useLocale();
  useEffect(() => {
    if (!topic) return;
    const target = document.getElementById(sectionId(topic));
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [topic, language]);

  return <article className="help-page" aria-labelledby="help-title">
    <header className="help-hero">
      <p className="eyebrow">{t('ONLINE HELP', 'ONLINE-HILFE')}</p>
      <h1 id="help-title">{t('Using StageHarbour', 'Bedienung von StageHarbour')}</h1>
      <p className="lead">{t('Tools, gestures, keyboard shortcuts, and wall finishes. All dimensions are in millimetres.',
        'Kurzüberblick zu Werkzeugen, Mausgesten, Tastaturkürzeln und Wandoberflächen. Maße sind immer Millimeter.')}</p>
    </header>

    <nav className="help-toc" aria-label={t('Contents', 'Inhalt')}>
      {HELP_TOPICS.map(item =>
        <a key={item.topic} href={`#/help/${item.topic}`}>{t(item.english, item.german)}</a>)}
    </nav>

    {language === 'en' ? <HelpEnglish /> : <HelpGerman />}
  </article>;
}

function HelpGerman() {
  return <>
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

    <section id="hilfe-crew">
      <h2>Crew-Ansicht</h2>
      <p>Wählen Sie unter Produktionen ein Bühnenbild und seine Spielstätte. Auf einem schmalen Touchbildschirm öffnet
        eine ausgewählte Produktion direkt die Crew-Ansicht. Auf anderen Geräten finden Sie sie in der Produktionsnavigation.</p>
      <ul>
        <li><strong>Plan</strong> zeigt den Grundriss oder die Raumsicht.</li>
        <li><strong>Bestand</strong> findet eingesetzte Bauteile über Etikett, Bezeichnung oder Variante. Die Details zeigen
          Position, Drehung und geplante Oberflächen. „Im Grundriss zeigen“ springt zum Objekt.</li>
        <li><strong>Prüfung</strong> zeigt die aktuellen Hinweise zum gespeicherten Bühnenbild.</li>
        <li><strong>Dokumente</strong> öffnet freigegebene PDFs der gehosteten Anwendung.</li>
      </ul>
      <p>„Bühnenbild bearbeiten“ öffnet den Editor mit Ihren bestehenden Bearbeitungsrechten.</p>
    </section>

    <section id="hilfe-installation">
      <h2>StageHarbour installieren</h2>
      <p>Wenn Ihr Browser eine App-Installation anbietet, können Sie StageHarbour über das Installationssymbol
        oder das Browsermenü in einem eigenen Fenster öffnen. Sie können denselben Arbeitsbereich auch direkt im Browser verwenden.</p>
      <p>Die gehostete Anwendung benötigt eine Verbindung. Der lokale Demo-Modus speichert seine Daten im Browser
        und verwendet dessen Speicherlimits. Sichern Sie Ihre lokalen Daten über „Arbeitsbereich speichern…“ als Datei.</p>
    </section>

    <section id="hilfe-schedule">
      <h2>Teamkalender</h2>
      <p>Unter <a href="#/next/schedule">Termine</a> einen Tag wählen und eine Probe, einen Aufbau oder ein Gastspiel eintragen.
        Mit <strong>Nicht da</strong> eine Abwesenheit erfassen. Unter <strong>Abwesenheiten</strong> lässt sich ein Eintrag wieder entfernen.</p>
      <p>Unter <strong>Feiertage &amp; Schulferien</strong> eine .ics-Datei mit ganztägigen Einzelterminen auswählen,
        die Anzahl prüfen und den Kalender hinzufügen. Eine gleichnamige Datei kann den bisherigen Kalender ersetzen.
        Ferien und Feiertage erscheinen als Hinweise und bleiben beim Kalenderexport außen vor.</p>
      <p>In der Browserdemo zeigt die Produktionsplanung Überschneidungen mit Gastspielen.
        Teamtermine und Abwesenheiten sind in der Arbeitsbereichsdatei enthalten. Die Beispielplanung gilt bis zum Neuladen.
        In der Theaterkasse nur fiktive Zahlungen ausprobieren. Beim Verlassen der Seite werden sie verworfen.</p>
    </section>

    <section id="hilfe-werkzeuge">
      <h2>Werkzeuge</h2>
      <p>Bühnenbild und Spielstätte starten mit einem großen Grundriss. Oben wechseln Sie zwischen
        <strong> Grundriss</strong>, <strong>Raumsicht</strong> (Spielstätte: <strong>Raumansicht</strong>) und
        auf größeren Bildschirmen <strong>Geteilt</strong>.
        Rechts öffnen Sie <strong>Details</strong> (Eigenschaften), <strong>Bibliothek</strong>, <strong>Licht</strong> oder <strong>Anzeige</strong>.
        Eingaben bleiben beim Wechsel der Seitenleiste erhalten.
        <strong> Anheften</strong> hält die Bibliothek nach dem Platzieren geöffnet.</p>
      <p>Im Bühnenbild können Sie auf breiten Fenstern unter <strong>Ansicht → Bibliothek links anzeigen</strong> den
        Katalog neben dem Grundriss öffnen. <strong>Objekte</strong> zeigt den Objektbaum. Mit <strong>Fokusmodus</strong> vergrößern
        Sie die Zeichenfläche. Das Kürzel <kbd>Alt</kbd>+<kbd>Umschalt</kbd>+<kbd>F</kbd> lässt sich im Menü <strong>Ansicht</strong> ändern.</p>
      <h3>Bühnenbild</h3>
      <ul>
        <li><strong>Wand / Stütze</strong> — links in der Werkzeugleiste; weitere Platzhalter unter <strong>Einfügen</strong>. Klick im Grundriss setzt das Objekt.</li>
        <li><strong>Mit der Tastatur platzieren</strong> — Pfeiltasten bewegen die Vorschau um 100 mm, mit <kbd>Umschalt</kbd> um
          500 mm. <kbd>R</kbd> dreht, <kbd>Enter</kbd> platziert und <kbd>Esc</kbd> bricht ab.</li>
        <li><strong>Auswahl</strong> — Klick wählt; Ziehen auf dem Boden umschließt (nur vollständig enthaltene Objekte).</li>
        <li><strong>Shift+Klick</strong> — zur Mehrfachauswahl hinzufügen oder entfernen.</li>
        <li><strong>Gruppieren</strong> — <kbd>G</kbd> oder <kbd>Strg</kbd>+<kbd>G</kbd>; ausgewählte Teile drehen und verschieben um einen gemeinsamen Drehpunkt.</li>
        <li><strong>Kabel</strong> — Polylinie zeichnen (Enter/Doppelklick beendet); Anklicken wählt; nochmal auf die Linie klicken fügt einen Zwischenpunkt ein; Zwischenpunkt + Entf entfernt ihn; Entf ohne Punktwahl löscht den Weg.</li>
      </ul>
      <p>Im Bühnenbildeditor finden Sie Dokumente für Regie/Probe, Darstellende und Aufbau/Technik unter <strong>Datei</strong>,
        Kopieren und Gruppieren unter <strong>Bearbeiten</strong> und weitere Objekte unter <strong>Einfügen</strong>.
        Der Bühnenbildname öffnet das Menü zum Umbenennen und Bearbeiten der Spielstätte.
        <strong> Auswahl</strong> links beendet das Platzieren; die Werkzeughinweise stehen unten.</p>
      <h3>Spielstätte</h3>
      <ul>
        <li><strong>Eckpunkt / Kante</strong> — Umriss verfeinern oder parallel verschieben.</li>
        <li><strong>Feste Wand</strong> — zwei Punkte, 15°-Winkel; optional Wandtyp oder gezeichneter Ausschnitt (Übergang zur Hallenschale).</li>
        <li><strong>Bogenwand</strong> — legt eine gekrümmte Wand mit Türöffnung in die <strong>Hallenschale</strong> (editierbare Geometrie, ADR&nbsp;0016). In der Raumansicht prüfen.</li>
        <li><strong>Podest, Treppe, Stuhl, …</strong> — Katalog-Einrichtung der Halle (Bauteile), nicht Teil der Hallenschale.</li>
        <li><strong>Traverse / Molton / Lüftung / Notausgang</strong> — zeichnen oder setzen; Speichern legt eine neue Spielstättenfassung an.</li>
      </ul>
    </section>

    <section id="hilfe-gesten">
      <h2>Gesten &amp; Navigation</h2>
      <ul>
        <li><strong>Grundriss</strong> — Objekt zum Verschieben ziehen. Mit gedrückter mittlerer Maustaste ziehen oder scrollen, um den Ausschnitt zu verschieben. Strg/Cmd+Scroll zoomt. Das Raster beträgt 1&nbsp;m oder 50&nbsp;cm.</li>
        <li><strong>Touchscreen</strong> — Im Auswahlmodus mit zwei Fingern verschieben oder durch Spreizen und Zusammenziehen zoomen. In der Crew-Ansicht nach dem Vergrößern mit einem Finger verschieben. „Passend“ zeigt den ganzen Plan.</li>
        <li><strong>Raumsicht</strong> — Mit mittlerer Maustaste oder Alt und linker Maustaste ziehen zum Drehen. Rechts ziehen verschiebt, Scrollen zoomt. In Vorschauen dreht auch die linke Maustaste. Auf Touchscreens mit einem Finger drehen, mit zwei Fingern verschieben oder zoomen. In der Draufsicht, Vorderansicht und Seitenansicht verschieben die Drehgesten den Ausschnitt.</li>
        <li><strong>Drehen</strong> — orange ↻-Griff am ausgewählten Objekt.</li>
        <li><strong>Einrasten</strong> — Vorderseite bei ⅓·½·⅔, Stirnseiten, Mittellinie, 15°-Winkel; <kbd>Alt</kbd> umgeht das Einrasten.</li>
        <li><strong>Platzieren abbrechen</strong> — Escape oder Klick in freien Raum (auch in der Raumsicht).</li>
        <li><strong>Überschneidungen</strong> — erscheinen rot auf dem Grundriss.</li>
      </ul>
    </section>

    <section id="hilfe-kuerzel">
      <h2>Tastatur</h2>
      <h3>Gemeinsam (Bühnenbild, Spielstätte, Bühnentechnik)</h3>
      <table className="help-keys">
        <thead><tr><th>Taste</th><th>Wirkung</th></tr></thead>
        <tbody>
          <tr><td><kbd>Escape</kbd></td><td>Platzieren / Ziehen abbrechen oder Auswahl aufheben</td></tr>
          <tr><td><kbd>Entf</kbd> / <kbd>Backspace</kbd></td><td>Auswahl löschen</td></tr>
          <tr><td><kbd>Strg</kbd>/<kbd>Cmd</kbd>+<kbd>Z</kbd></td><td>Rückgängig</td></tr>
          <tr><td><kbd>Strg</kbd>/<kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd> oder <kbd>Y</kbd></td><td>Wiederholen</td></tr>
          <tr><td><kbd>Strg</kbd>/<kbd>Cmd</kbd>+<kbd>S</kbd></td><td>Speichern anstoßen</td></tr>
          <tr><td><kbd>Alt</kbd> (während Ziehen)</td><td>Einrasten vorübergehend aus</td></tr>
        </tbody>
      </table>
      <h3>Bühnenbild &amp; Spielstätte</h3>
      <table className="help-keys">
        <thead><tr><th>Taste</th><th>Wirkung</th></tr></thead>
        <tbody>
          <tr><td><kbd>Strg</kbd>/<kbd>Cmd</kbd>+<kbd>C</kbd> / <kbd>X</kbd> / <kbd>V</kbd></td><td>Kopieren / Ausschneiden / Einfügen (Kopie hängt am Zeiger)</td></tr>
          <tr><td><kbd>G</kbd> oder <kbd>Strg</kbd>/<kbd>Cmd</kbd>+<kbd>G</kbd></td><td>Gruppieren bzw. Gruppe auflösen (nur Bühnenbild)</td></tr>
          <tr><td><kbd>Enter</kbd></td><td>Kabelzug beenden; Freihaltezone schließen (≥&nbsp;3 Punkte)</td></tr>
        </tbody>
      </table>
      <h3>Raumsicht (3D)</h3>
      <table className="help-keys">
        <thead><tr><th>Taste</th><th>Wirkung</th></tr></thead>
        <tbody>
          <tr><td><kbd>Leertaste</kbd></td><td>Auswählen</td></tr>
          <tr><td><kbd>M</kbd></td><td>Verschieben</td></tr>
          <tr><td><kbd>Q</kbd></td><td>Drehen</td></tr>
          <tr><td><kbd>P</kbd></td><td>Größe ziehen (Katalogregeln / Varianten)</td></tr>
        </tbody>
      </table>
      <p className="muted">Die Buchstaben entsprechen den Werkzeugen im Bühnentechnik-Designer. „Größe ziehen“ ändert nur Maße innerhalb der Katalogregeln, kein freies Modellieren.</p>
      <h3>Bühnentechnik-Designer</h3>
      <table className="help-keys">
        <thead><tr><th>Taste</th><th>Wirkung</th></tr></thead>
        <tbody>
          <tr><td><kbd>Leertaste</kbd></td><td>Auswählen</td></tr>
          <tr><td><kbd>M</kbd> / <kbd>Q</kbd> / <kbd>P</kbd></td><td>Verschieben / Drehen / Drücken/Ziehen</td></tr>
          <tr><td><kbd>K</kbd></td><td>Teilen</td></tr>
          <tr><td><kbd>R</kbd> / <kbd>L</kbd> / <kbd>C</kbd> / <kbd>V</kbd></td><td>Rechteck / Linie / Kreis / Vieleck</td></tr>
          <tr><td><kbd>T</kbd> / <kbd>I</kbd></td><td>Maßband / Ausprobieren</td></tr>
          <tr><td><kbd>G</kbd> oder <kbd>Strg</kbd>/<kbd>Cmd</kbd>+<kbd>G</kbd></td><td>Gruppe aus Auswahl</td></tr>
          <tr><td><kbd>Strg</kbd>/<kbd>Cmd</kbd>+<kbd>A</kbd></td><td>Alles auswählen</td></tr>
          <tr><td><kbd>Strg</kbd>/<kbd>Cmd</kbd>+<kbd>Rechtsklick</kbd></td><td>Werkzeug-Kreismenü</td></tr>
        </tbody>
      </table>
      <p className="muted">In Eingabefeldern greifen die Systemkürzel der Felder; Editor-Befehle sind dort deaktiviert.
        Im Designer ist <kbd>C</kbd> das Kreis-Werkzeug; Kopieren/Einfügen von Körpern folgt später.</p>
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
        <li>Werkzeuge in der 3D-Leiste: <strong>Auswählen</strong> (Leertaste), <strong>Verschieben</strong> (M), <strong>Drehen</strong> (Q), <strong>Größe ziehen</strong> (P) — gleiche Buchstaben wie im Designer.</li>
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
      <p>Unter <strong>Bühnentechnik</strong> modellieren Sie Bauteile direkt in der 3D-Ansicht (Zeichnen, Drücken/Ziehen, Verschieben, Drehen).
        Gewählte Maße werden zu <strong>Attributen</strong> (Formeln) und freigegebenen <strong>Optionen</strong> für das Platzieren im Bühnenbild.</p>
      <ul>
        <li><strong>Bibliothek</strong> — links öffnen, suchen, als Favorit markieren, archivieren, duplizieren. Die <strong>Beispielbibliothek</strong>
          liefert fertige Bauteile; mit <strong>Als Kopie anlegen</strong> entsteht eine eigene Fassung.</li>
        <li><strong>Werkzeuge</strong> — Leiste links oder <kbd>Strg</kbd>+Rechtsklick-Kreismenü. Buchstaben siehe <a href="#/hilfe/kuerzel">Tastatur</a>.
          Auf einer Platte: Umriss zeichnen, dann mit Drücken/Ziehen nach hinten das Loch schneiden.</li>
        <li><strong>Maße</strong> — während eines Werkzeugs Zahlen tippen (z.&nbsp;B. <code>1200;600</code>) und Enter.</li>
        <li><strong>Gruppe</strong> (<kbd>G</kbd>) — Auswahl gemeinsam bewegen; <strong>In die Bibliothek</strong> macht daraus ein wiederverwendbares Bauteil.</li>
        <li><strong>Optionen / Attribute / Zuschnitt / Prüfung</strong> — rechts. Formeln und Varianten bleiben verfügbar; der Einstieg ist das Modellieren.</li>
        <li><strong>Revisionen</strong> — jedes Speichern (<kbd>Strg</kbd>+<kbd>S</kbd>) legt eine neue Revision an; Bühnenbilder behalten die Revision, die sie verwenden.</li>
        <li><strong>Austausch</strong> — Exportieren lädt eine <code>.stageharbour-parts.json</code>-Datei herunter; Importieren legt neue Bauteile an
          oder ergänzt bekannte um eine Revision und zeigt einen Bericht.</li>
      </ul>
      <p className="muted">Mit der Rolle Ansicht lassen sich Bauteile ansehen und exportieren, aber nicht ändern.
        Das Bühnenbild platziert nur veröffentlichte Bauteile — freies Modellieren gehört in die Bühnentechnik (und künftig in die Spielstätten-Hülle).</p>
    </section>

    <p className="help-footer muted">Kurzhilfe im Editor: Schaltfläche <strong>Bedienung</strong> in der Statusleiste · diese Seite jederzeit unter Hilfe im Arbeitsbereich.</p>
  </>;
}
