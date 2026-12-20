import type { ReactNode } from 'react';

function Shortcuts({ title, rows }: { title: string; rows: readonly (readonly [string, string])[] }) {
  return <>
    <h3>{title}</h3>
    <table className="help-keys">
      <thead><tr><th scope="col">Key</th><th scope="col">Action</th></tr></thead>
      <tbody>{rows.map(([keys, action]) => <tr key={keys}><td><kbd>{keys}</kbd></td><td>{action}</td></tr>)}</tbody>
    </table>
  </>;
}

function Topic({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return <section id={`hilfe-${id}`}><h2>{title}</h2>{children}</section>;
}

export function HelpEnglish() {
  return <>
    <Topic id="ablauf" title="Workflow">
      <ol>
        <li>Create or choose a <strong>venue</strong> with its outline, fixed walls, platforms, and overhead fixtures.</li>
        <li>Open a <strong>production and scene</strong>. Place movable walls and props on the floor plan.</li>
        <li>Apply dimensions in <strong>Properties</strong> and check the result in <strong>3D view</strong>.</li>
        <li>Open the PDF studio from <strong>File</strong> to edit ready-made pages, change their order, or add a layout. Check the print preview before exporting. The document draft saves automatically.</li>
        <li>Use <strong>Export as glTF</strong> (.glb, in metres) or <strong>Export as MVR</strong> (My Virtual Rig, in millimetres) from the File menu to download the saved scene and venue. The export excludes GDTF fixtures and surface images.</li>
      </ol>
      <p className="muted">The status beside the scene name shows whether it is saved or has a conflict. Resolve pending changes before leaving the scene.</p>
    </Topic>
    <Topic id="crew" title="Crew view">
      <p>Select a scene and its venue under <strong>Productions</strong>. On a narrow touch screen, a selected production opens in Crew view. On other devices, use the production navigation.</p>
      <ul>
        <li><strong>Plan</strong> shows the floor plan or 3D view.</li>
        <li><strong>Inventory</strong> searches placed parts by label, name, or variant. Inspect position, rotation, and planned finishes, then choose the action to locate the object on the plan.</li>
        <li><strong>Review</strong> shows current issues for the saved scene.</li>
        <li><strong>Documents</strong> opens issued PDFs in the hosted application.</li>
      </ul>
      <p><strong>Edit scene</strong> opens the editor with your existing permissions.</p>
    </Topic>
    <Topic id="installation" title="Install StageHarbour">
      <p>Use your browser’s install icon or menu, when offered, to open StageHarbour in its own window. You can also use the same workspace directly in the browser.</p>
      <p>The hosted application requires a connection. Local demo data is stored in the browser and subject to its storage limits. Use <strong>Save workspace…</strong> to back up your data to a file.</p>
    </Topic>
    <Topic id="schedule" title="Team schedule">
      <p>In <a href="#/next/schedule">Schedule</a>, pick a day and add a rehearsal, build day or show.
        Choose <strong>Unavailable</strong> to record an absence. Open <strong>Absences</strong> to remove one.</p>
      <p>Open <strong>Public &amp; school holidays</strong>, choose an .ics file of individual all-day events,
        review the count and add the calendar. Uploading the same filename lets you replace it.
        Holidays appear as reminders and stay out of team calendar exports.</p>
      <p>In the browser demo, production planning shows conflicts with bookings. Workspace files include team events and absences.
        Planning changes last until you reload. Try fictional payments in Treasury. They reset when you leave the page.</p>
    </Topic>

    <Topic id="werkzeuge" title="Tools">
      <p>Scene and venue editors open on a large floor plan. Switch between the floor plan, 3D view, or split view on wider screens. The right dock offers details, the library, lighting, and display controls. Entries stay in place when you switch panels. Pin the library to keep it open after placing an object.</p>
      <p>On wide screens, use the <strong>View</strong> menu to show the library beside the plan. <strong>Objects</strong> opens the object tree. <strong>Focus mode</strong> expands the drawing area. Change its <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd> shortcut in the View menu.</p>
      <h3>Scene</h3>
      <ul>
        <li><strong>Wall and brace</strong> are in the left toolbar. Find other placeholders under <strong>Insert</strong> and click the plan to place an object.</li>
        <li>To place with the keyboard, move the preview with the arrow keys in steps of 100 mm, or 500 mm with <kbd>Shift</kbd>. Press <kbd>R</kbd> to rotate, <kbd>Enter</kbd> to place, and <kbd>Escape</kbd> to cancel.</li>
        <li>Click to select. Drag on the floor to select objects entirely within the rectangle. Shift-click to add or remove objects.</li>
        <li><strong>Group</strong> with <kbd>G</kbd> or <kbd>Ctrl</kbd>+<kbd>G</kbd> to move and rotate parts around a shared pivot.</li>
        <li>Draw a <strong>cable</strong> as a polyline. Press Enter or double-click to finish. Click a selected line to add a point. Delete a selected point or delete the entire path with no point selected.</li>
      </ul>
      <p>Find rehearsal, performers’, and technical documents under <strong>File</strong>, copy and group under <strong>Edit</strong>, and more objects under <strong>Insert</strong>. Use the scene name menu to rename the scene or edit its venue. Choose <strong>Select</strong> to exit placement. Tool hints appear at the bottom.</p>
      <h3>Venue</h3>
      <ul>
        <li>Use a <strong>vertex or edge</strong> to refine the outline or move an edge parallel to itself.</li>
        <li>Draw a <strong>fixed wall</strong> from two points with 15° snapping. You can use a wall type or draw a cutout.</li>
        <li>Add a <strong>curved wall</strong> with a doorway to the editable venue shell and check it in the 3D view.</li>
        <li>Use catalogue parts for furnishings such as platforms, stairs, and chairs.</li>
        <li>Draw or place trusses, masking drapes, ventilation, and emergency exits. Saving publishes a new venue revision.</li>
      </ul>
    </Topic>
    <Topic id="gesten" title="Gestures and navigation">
      <ul>
        <li>In a 2D editor, drag an object to move it. Drag with the middle mouse button or scroll to pan. Use Ctrl/Cmd+scroll to zoom. The grid uses 1 m or 50 cm spacing.</li>
        <li>With the selection tool active, move two fingers together to pan or pinch to zoom. In crew view, zoom in and drag with one finger. Fit to view restores the whole plan.</li>
        <li>In 3D, drag with the middle button or hold Alt and drag with the left button to orbit. Right-drag to pan and scroll to zoom. Previews also allow left-drag to orbit. On touchscreens, drag with one finger to orbit and use two fingers to pan or pinch to zoom. In top, front and side views, orbit gestures pan instead.</li>
        <li>Use the orange ↻ handle to rotate a selected object.</li>
        <li>Snap to front-face positions at ⅓, ½, and ⅔, end faces, centrelines, or 15° angles. Hold <kbd>Alt</kbd> to bypass snapping.</li>
        <li>Press Escape or click empty space to cancel placement. Overlaps appear red in the plan.</li>
      </ul>
    </Topic>
    <Topic id="kuerzel" title="Keyboard shortcuts">
      <Shortcuts title="Scene, venue, and parts designer" rows={[
        ['Escape', 'Cancel placement or drag, or clear selection'],
        ['Delete / Backspace', 'Delete selection'],
        ['Ctrl/Cmd+Z', 'Undo'],
        ['Ctrl/Cmd+Shift+Z or Y', 'Redo'],
        ['Ctrl/Cmd+S', 'Save'],
        ['Alt (while dragging)', 'Temporarily disable snapping'],
      ]} />
      <Shortcuts title="Scene and venue" rows={[
        ['Ctrl/Cmd+C / X / V', 'Copy, cut, or paste at the pointer'],
        ['G or Ctrl/Cmd+G', 'Group or ungroup (scene only)'],
        ['Enter', 'Finish a cable path or close a keep-clear zone with at least three points'],
      ]} />
      <Shortcuts title="3D view" rows={[
        ['Space', 'Select'], ['M', 'Move'], ['Q', 'Rotate'], ['P', 'Drag to resize within catalogue rules'],
      ]} />
      <Shortcuts title="Parts designer" rows={[
        ['Space', 'Select'], ['M / Q / P', 'Move, rotate, or push/pull'], ['K', 'Split'],
        ['R / L / C / V', 'Rectangle, line, circle, or polygon'], ['T / I', 'Tape measure or try out'],
        ['G or Ctrl/Cmd+G', 'Group selection'], ['Ctrl/Cmd+A', 'Select all'], ['Ctrl/Cmd+Right-click', 'Open radial tool menu'],
      ]} />
      <p className="muted">Text fields use standard editing shortcuts. In the designer, <kbd>C</kbd> selects the circle tool.</p>
    </Topic>
    <Topic id="oberflaechen" title="Wall finishes">
      <p>Open <strong>Finishes</strong> in the properties of a scene wall or a fixed venue wall.</p>
      <ul>
        <li><strong>All sides the same</strong> applies one material to the front, back, and edges.</li>
        <li><strong>Per side</strong> sets a finish independently for the front, back, and edges. <strong>Two bands</strong> splits a face horizontally at a height measured from the bottom. The default split is 1200 mm.</li>
        <li>Choose matte <strong>RAL paint</strong> or a material such as wood, fabric, or stone. The textures are loaded from Pascal’s public library.</li>
        <li>Pattern size is the approximate texture tile width in millimetres. Rotate the grain or pattern by 0°, 90°, 180°, or 270°.</li>
      </ul>
      <p>Use enhanced 3D rendering to judge finishes. The simple rendering mode and the floor plan use simplified visual cues.</p>
    </Topic>
    <Topic id="raumsicht" title="3D view">
      <p>Use <strong>Lighting</strong> for base lighting and saved looks. Open the lighting console from the 3D toolbar for master, base lighting, blackout, fixture faders, and look controls.</p>
      <ul>
        <li>Use top, front, side, audience, and orbit views, or fit the stage into the view.</li>
        <li>Use the 3D toolbar or shortcuts for select, move, rotate, and resize. Clicking empty space clears the selection.</li>
        <li>Display controls toggle labels, trusses, and fixtures and select the environment. Enhanced rendering shows materials and textures. Simple rendering uses flat colours.</li>
        <li>High render quality adds soft shadows for the main light and sharper output on high-resolution screens, with increased GPU work.</li>
      </ul>
    </Topic>
    <Topic id="bestand" title="Inventory">
      <p>Manage stock panels and catalogue wall types with doors and windows under <strong>Inventory</strong>. Use the object library to design and place objects.</p>
      <ul>
        <li><strong>Start with the scene.</strong> Physical panels can be assigned to scene walls later.</li>
        <li>Copying or adapting to another venue creates an independent scene and clears physical panel assignments.</li>
        <li>Set finishes in the wall inspector. One-off wall types can belong to a scene, while catalogue types are available in inventory.</li>
      </ul>
    </Topic>
    <Topic id="designer" title="Parts designer">
      <p>Draw, push or pull, move, and rotate bodies directly in 3D. Turn dimensions into formula attributes and publish options for placing parts in a scene.</p>
      <ul>
        <li>Search, favourite, archive, or duplicate parts in the <strong>Library</strong>. Copy a starter part to create your own revision.</li>
        <li>Use the toolbar or the Ctrl+right-click radial menu. For a hole in a panel, draw a profile on its face and push it inward. Pull it outward to add material.</li>
        <li>Type dimensions while a tool is active, for example <code>1200;600</code>, and press Enter.</li>
        <li>Use <kbd>G</kbd> to move a group together. Save it to the library to reuse it as a part.</li>
        <li>Open options, attributes, cut lists, or issues in the right dock.</li>
        <li>Saving creates a new revision. Existing scenes keep the revision they use. Viewers can inspect and export parts.</li>
        <li>Export a <code>.stageharbour-parts.json</code> file to exchange parts. Import creates new parts or new revisions and displays a report.</li>
      </ul>
    </Topic>
    <p className="help-footer muted">Use the Help button in the editor’s status bar or open Help from the workspace.</p>
  </>;
}
