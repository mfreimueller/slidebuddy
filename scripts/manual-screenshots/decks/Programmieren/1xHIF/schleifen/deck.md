---
marp: true
theme: default
title: Schleifen in Java
slug: schleifen-in-java
paginate: true
size: 16:9
lang: de
---

<!-- _class: lead -->

# Schleifen in Java
## Programmieren · 1. Jahrgang

---

## Wozu Schleifen?

- Dieselben Anweisungen mehrmals ausführen
- Ohne den Code zu kopieren
- **for**: wenn die Anzahl feststeht
- **while**: solange eine Bedingung gilt

---

## Die for-Schleife

```java
for (int i = 1; i <= 5; i++) {
    System.out.println(i);
}
```

---

## Kurz-Check: for

```exercise
{
  "type": "mc",
  "title": "Ausgabe einer for-Schleife",
  "question": "Was gibt for (int i = 0; i < 3; i++) System.out.print(i); aus?",
  "options": ["123", "012", "0123", "12"],
  "correctIndex": 1
}
```

---

## Die while-Schleife

```java
int n = 10;
while (n > 0) {
    System.out.println(n);
    n = n - 3;
}
```

---

## Kurz-Check: Summe

```exercise
{
  "type": "parsons",
  "title": "Summe von 1 bis n",
  "description": "Bringe die Zeilen in die richtige Reihenfolge: Das Programm gibt die Summe 1 + 2 + … + n aus.",
  "solution": [
    { "code": "int summe = 0;", "indent": 0 },
    { "code": "for (int i = 1; i <= n; i++) {", "indent": 0 },
    { "code": "summe += i;", "indent": 1 },
    { "code": "}", "indent": 0 },
    { "code": "System.out.println(summe);", "indent": 0 }
  ],
  "redHerrings": [
    { "code": "for (int i = 0; i < n; i++) {", "indent": 0 }
  ]
}
```

---

## for oder while?

| Situation | Schleife |
| --- | --- |
| 10-mal etwas ausgeben | for |
| Eingaben lesen, bis 0 kommt | while |
| Alle Elemente eines Arrays | for |

---

## Kurz-Check: Begriff

```exercise
{
  "type": "text",
  "title": "Schleifenkopf",
  "prompt": "Wie heißt die Schleife, die ihre Bedingung erst am Ende prüft und deshalb mindestens einmal läuft? (zwei Wörter)",
  "accepted": ["do while", "do-while", "do-while-Schleife", "do while Schleife"]
}
```

---

## Austausch

```exercise
{
  "type": "open",
  "title": "Endlosschleife",
  "prompt": "Beschreibe in einem Satz, wann eine while-Schleife nie endet.",
  "input": "text",
  "placeholder": "Eine while-Schleife endet nie, wenn …"
}
```

---

## Zusammenfassung

- **for**: Zähler, Bedingung, Schritt in einer Zeile
- **while**: prüft die Bedingung vor jedem Durchlauf
- Achte darauf, dass die Bedingung irgendwann falsch wird
