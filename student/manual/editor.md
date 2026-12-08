# Der Editor

**„Bearbeiten“** in der Liste der Foliensätze öffnet den Editor. Er hat drei Spalten: links die Folien, in der Mitte die gewählte Folie, rechts die Vorschau.

![Editor mit einer Aufzählungsfolie](/images/editor.png)

Alles wird **automatisch gespeichert** („Gespeichert“ oben). Mit den Pfeilen daneben oder mit Strg/⌘+Z machen Sie Änderungen rückgängig.

## Folien

- Ein Klick auf eine Folie links öffnet sie. Über **⋯** an der Folie verschieben, duplizieren oder löschen Sie sie oder fügen eine Folie davor oder danach ein. Alt + Pfeiltaste verschiebt die gewählte Folie.
- **„Folie +“** fügt nach der gewählten Folie eine neue ein. Sie wählen dabei eine Vorlage:

![Vorlagen für eine neue Folie](/images/editor-neue-folie.png)

| Vorlage | Inhalt |
|---|---|
| Titel | Titel und Untertitel, als erste Folie gedacht |
| Aufzählung | Überschrift mit Punkten |
| Code | Überschrift mit Codeblock, mit Syntaxhervorhebung |
| Bild, Bild vollflächig | Überschrift mit Bild, oder ein Bild über die ganze Folie |
| Tabelle | Überschrift mit Tabelle |
| Zwei Spalten | zwei Listen nebeneinander |
| Übung | eine [Übung](/uebungen) |
| Markdown | freier Text für alles andere |

Mit **„Folientyp ändern“** wechseln Sie den Typ einer bestehenden Folie. Ein kleines **„Gültig“** zeigt, dass die Folie fehlerfrei ist. Sonst steht dort, was fehlt.

![Titelfolie im Formular](/images/editor-titel.png)

## Vorschau

Rechts sehen Sie die Folie so, wie sie am **Beamer** erscheint. Bei Übungsfolien wechseln Sie oben auf **„Handy der Schüler:innen“** und sehen die Übung so, wie die Klasse sie bekommt.

![Vorschau einer Übung, wie sie am Handy erscheint](/images/editor-handy.png)

## Markdown-Modus

Ein Foliensatz ist intern eine Markdown-Datei im Format von [Marp](https://marp.app/). Oben rechts schalten Sie zwischen **„Formular“** und **„Markdown“** um. Im Markdown-Modus bearbeiten Sie den ganzen Foliensatz als Text. Folien trennen Sie mit einer Zeile `---`, davor eine Leerzeile. Übungen stehen als JSON in einem Block mit der Kennung `exercise`.

![Markdown-Modus mit einer Übung als JSON](/images/editor-markdown.png)

Das ist praktisch, wenn Sie Folien aus einer anderen Präsentation übernehmen oder [Übungen von einer KI](/ki) einfügen. Mit **„Bild einfügen“** laden Sie ein Bild hoch und setzen es an der Cursorposition ein.

::: tip Wann wirken Änderungen?
Sofort in der Vorschau, und für die Schüler:innen ab der nächsten Präsentation. Eine laufende Präsentation bleibt unverändert.
:::
