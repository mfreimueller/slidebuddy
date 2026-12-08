# Übungen mit KI schreiben

Übungen lassen sich gut von einer KI wie Claude oder ChatGPT vorbereiten. SlideBuddy bringt dafür eine fertige Anleitung mit, einen sogenannten **Skill**: Er beschreibt das Format der Übungen, gibt Regeln für gute Übungen und enthält ein Prüfskript.

## Mit einem Chat-Programm

1. Laden Sie den Skill herunter: [create-deck-exercises.zip](./create-deck-exercises.zip).
2. In **Claude** (claude.ai oder Desktop-App) laden Sie das Zip in den Einstellungen als Skill hoch. In anderen Programmen hängen Sie die Datei `SKILL.md` aus dem Zip an Ihre Nachricht an.
3. Kopieren Sie im Editor im **Markdown-Modus** den Foliensatz (oder laden Sie ihn mit **⋯ → Herunterladen (.md)** herunter) und geben Sie ihn der KI.
4. Schreiben Sie, was Sie brauchen, zum Beispiel:

   > Füge nach Folie 5 zwei Übungsfolien ein: ein Parsons-Puzzle zur while-Schleife (5 bis 7 Zeilen, eine falsche Zeile) und eine Textantwort zum Begriff „Endlosschleife“.

5. Fügen Sie die neuen Folien im Markdown-Modus ein und prüfen Sie sie in der Vorschau, besonders die Lösungen.

::: warning Lösungen selbst prüfen
Eine KI irrt sich auch bei einfachen Aufgaben. Lösen Sie jede Übung einmal selbst, bevor Sie sie in der Stunde verwenden.
:::

## Mit Claude Code und dem Kommandozeilenwerkzeug

Für ganze Foliensätze gibt es das Kommandozeilenwerkzeug `slidebuddy`. Damit holt ein KI-Agent wie Claude Code einen Foliensatz vom Server, bearbeitet ihn als Datei, prüft und zeigt ihn als Bilder und lädt ihn wieder hoch. Jede Änderung landet im [Verlauf](/foliensaetze#verlauf) und lässt sich wiederherstellen.

Dafür brauchen Sie einen persönlichen Zugangsschlüssel (Agent-Token), den die Person ausstellt, die SlideBuddy betreibt. Geben Sie den Schlüssel nie in einen Chat ein, sondern nur in Ihrem eigenen Terminal bei `slidebuddy login`.
