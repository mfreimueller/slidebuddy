---
marp: true
theme: spengergasse
title: Python Basics (excerpt)
---

# Python Basics

Excerpt with one exercise slide per type (plus open tasks). Each exercise slide holds exactly one exercise.

---

## Quick Check: Loops

```exercise
{
  "type": "mc",
  "title": "Loop range",
  "question": "Which header makes the loop print 0, 1, 2?",
  "options": ["for i in range(3):", "for i in range(1, 3):", "for i in range(2):"],
  "correctIndex": 0
}
```

---

## Quick Check: HTTP

```exercise
{
  "type": "text",
  "title": "HTTP create",
  "prompt": "Which HTTP verb is normally used to create a new resource?",
  "accepted": ["POST"]
}
```

---

## Quick Check: Sum of 1 to N

```exercise
{
  "type": "parsons",
  "title": "Sum of 1 to N",
  "description": "Read n and print 1 + 2 + ... + n.",
  "solution": [
    { "code": "n = int(input())", "indent": 0 },
    { "code": "total = 0", "indent": 0 },
    { "code": "for i in range(1, n + 1):", "indent": 0 },
    { "code": "total += i", "indent": 1 },
    { "code": "print(total)", "indent": 0 }
  ],
  "redHerrings": [{ "code": "for i in range(n):", "indent": 0 }]
}
```

---

## Quick Check: Mutability

One exercise per slide: put each exercise on its own slide and repeat the heading.

```exercise
{
  "type": "mc",
  "title": "Mutable type",
  "question": "Which of these types is mutable?",
  "options": ["tuple", "str", "list", "int"],
  "correctIndex": 2
}
```

---

## Quick Check: Mutability

```exercise
{
  "type": "text",
  "title": "Keyword for functions",
  "prompt": "Which keyword starts a function definition in Python?",
  "accepted": ["def"],
  "caseSensitive": true
}
```

---

## Research: Records vs. Lombok

```exercise
{
  "type": "open",
  "title": "Research: records vs. Lombok",
  "prompt": "Find out with your buddy when you would still use Lombok instead of a record.",
  "input": "text",
  "placeholder": "Write down what you found"
}
```

---

## Discuss with your buddy

```exercise
{
  "type": "open",
  "title": "Discussion: unit vs. integration test",
  "prompt": "Explain the difference between a unit test and an integration test to your buddy. Tap Done when you are finished.",
  "input": "none"
}
```

---

## Quick Check: Immutable types

```exercise
{
  "type": "mc",
  "title": "Immutable type",
  "question": "Which of these types is immutable?",
  "options": ["list", "dict", "tuple", "set"],
  "correctIndex": 2
}
```

---

## Opinion

```exercise
{
  "type": "open",
  "title": "Your opinion",
  "prompt": "Which of the four types do you use most often, and why?"
}
```
