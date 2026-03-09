require("dotenv").config();
const { tracer } = require("./tracing");
const express = require("express");
const cors = require("cors");
const Database = require("better-sqlite3");
const Anthropic = require("@anthropic-ai/sdk");
const { SpanStatusCode } = require("@opentelemetry/api");
const path = require("path");
const fs = require("fs");

const app = express();
const PORT = process.env.PORT || 3001;
const DB_PATH = process.env.DB_PATH || path.join(__dirname, "data", "recipes.db");

// ── AI provider config ────────────────────────────────────────────────────────
const AI_PROVIDER = process.env.AI_PROVIDER || "anthropic"; // "anthropic" | "ollama"
const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
const ANTHROPIC_MODEL = process.env.ANTHROPIC_MODEL || "claude-sonnet-4-20250514";
const OLLAMA_BASE_URL = process.env.OLLAMA_BASE_URL || "http://localhost:11434";
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || "qwen3.5:cloud";

if (AI_PROVIDER === "anthropic" && !ANTHROPIC_API_KEY) {
  console.error("ERROR: AI_PROVIDER is 'anthropic' but ANTHROPIC_API_KEY is not set");
  process.exit(1);
}

console.log(`AI provider: ${AI_PROVIDER}`);
console.log(`Model: ${AI_PROVIDER === "anthropic" ? ANTHROPIC_MODEL : OLLAMA_MODEL}`);

// ── Unified AI call (with OTel tracing) ──────────────────────────────────────
async function callAI({ system, messages, maxTokens = 1024, spanName = "ai.call", recipeId = null }) {
  const model = AI_PROVIDER === "anthropic" ? ANTHROPIC_MODEL : OLLAMA_MODEL;
  if (!tracer) return _callAIInner({ system, messages, maxTokens });

  return tracer.startActiveSpan(spanName, async (span) => {
    span.setAttributes({
      "ai.provider": AI_PROVIDER,
      "ai.model": model,
      "ai.max_tokens": maxTokens,
      ...(recipeId && { "recipe.id": String(recipeId) }),
    });
    const start = Date.now();
    try {
      const result = await _callAIInner({ system, messages, maxTokens });
      span.setAttributes({ "ai.duration_ms": Date.now() - start });
      span.setStatus({ code: SpanStatusCode.OK });
      return result;
    } catch (err) {
      span.setAttributes({ "ai.duration_ms": Date.now() - start });
      span.setStatus({ code: SpanStatusCode.ERROR, message: err.message });
      span.recordException(err);
      throw err;
    } finally {
      span.end();
    }
  });
}

async function _callAIInner({ system, messages, maxTokens }) {
  if (AI_PROVIDER === "ollama") {
    const res = await fetch(`${OLLAMA_BASE_URL}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: OLLAMA_MODEL,
        messages: [{ role: "system", content: system }, ...messages],
        max_tokens: maxTokens,
        stream: false,
      }),
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Ollama error ${res.status}: ${text}`);
    }
    const data = await res.json();
    return data.choices[0].message.content;
  }
  const client = new Anthropic({ apiKey: ANTHROPIC_API_KEY });
  const message = await client.messages.create({
    model: ANTHROPIC_MODEL,
    max_tokens: maxTokens,
    system,
    messages,
  });
  return message.content[0].text;
}

// ── Database setup ────────────────────────────────────────────────────────────
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new Database(DB_PATH);

db.exec(`
  CREATE TABLE IF NOT EXISTS recipes (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT    NOT NULL,
    emoji       TEXT    NOT NULL DEFAULT '🍽️',
    tags        TEXT    NOT NULL DEFAULT '[]',
    version     INTEGER NOT NULL DEFAULT 1,
    ingredients TEXT    NOT NULL DEFAULT '[]',
    steps       TEXT    NOT NULL DEFAULT '[]',
    notes       TEXT    NOT NULL DEFAULT '',
    rating      INTEGER NOT NULL DEFAULT 0,
    last_made   TEXT    NOT NULL DEFAULT 'never',
    created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS messages (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    recipe_id  INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
    role       TEXT    NOT NULL CHECK(role IN ('user', 'assistant')),
    content    TEXT    NOT NULL,
    created_at TEXT    NOT NULL DEFAULT (datetime('now'))
  );
`);

// Seed with sample recipes if empty
const count = db.prepare("SELECT COUNT(*) as n FROM recipes").get();
if (count.n === 0) {
  const insert = db.prepare(`
    INSERT INTO recipes (name, emoji, tags, version, ingredients, steps, notes, rating, last_made)
    VALUES (@name, @emoji, @tags, @version, @ingredients, @steps, @notes, @rating, @last_made)
  `);
  const insertMsg = db.prepare(`
    INSERT INTO messages (recipe_id, role, content) VALUES (?, ?, ?)
  `);

  const seedRecipes = [
    {
      name: "Ukrainian Borscht",
      emoji: "🍲",
      tags: JSON.stringify(["soup", "vegetable"]),
      version: 3,
      ingredients: JSON.stringify([
        "3 medium beets, peeled and grated",
        "1 small head cabbage, shredded",
        "3 medium potatoes, diced",
        "2 carrots, grated",
        "1 onion, diced",
        "3 cloves garlic, minced",
        "2 tbsp tomato paste",
        "6 cups vegetable broth",
        "2 tbsp olive oil",
        "1 tbsp apple cider vinegar ✦ (added v3)",
        "Salt, pepper, dill to taste",
        "Sour cream to serve",
      ]),
      steps: JSON.stringify([
        "Sauté onion and carrot in olive oil until soft, ~5 min.",
        "Add beets and tomato paste, cook 3 minutes.",
        "Add broth, potatoes, and cabbage. Simmer 20 minutes.",
        "Add garlic, season with salt and pepper.",
        "Just before serving, stir in apple cider vinegar. This is the key — it brightens the whole pot.",
        "Serve with fresh dill and a dollop of sour cream.",
      ]),
      notes: "The ACV at the end was a revelation. Don't skip it.",
      rating: 5,
      last_made: "2 days ago",
    },
    {
      name: "Blueberry Muffins",
      emoji: "🫐",
      tags: JSON.stringify(["baking", "breakfast"]),
      version: 1,
      ingredients: JSON.stringify([
        "2 cups all-purpose flour",
        "2 tsp baking powder",
        "½ tsp salt",
        "¾ cup sugar",
        "1 egg",
        "1 cup milk",
        "⅓ cup melted butter",
        "1½ cups fresh blueberries",
      ]),
      steps: JSON.stringify([
        "Preheat oven to 400°F. Grease a 12-cup muffin tin.",
        "Whisk together flour, baking powder, salt, and sugar.",
        "In another bowl, beat egg, then stir in milk and melted butter.",
        "Fold wet into dry until just combined — do not overmix.",
        "Fold in blueberries.",
        "Fill muffin cups ¾ full. Bake 20–25 min until golden.",
      ]),
      notes: "Came out too dense last time. Need to investigate.",
      rating: 3,
      last_made: "2 days ago",
    },
    {
      name: "Garlic Roasted Chicken",
      emoji: "🍗",
      tags: JSON.stringify(["dinner", "protein"]),
      version: 2,
      ingredients: JSON.stringify([
        "1 whole chicken, 3–4 lbs",
        "1 head of garlic, halved crosswise",
        "2 lemons, halved",
        "4 sprigs fresh thyme",
        "3 tbsp olive oil",
        "Salt and pepper",
      ]),
      steps: JSON.stringify([
        "Preheat oven to 425°F.",
        "Pat chicken dry. Season generously inside and out.",
        "Stuff cavity with garlic halves, lemon, and thyme.",
        "Rub outside with olive oil, salt, and pepper.",
        "Roast 1 hour 15 min until juices run clear.",
        "Rest 10 minutes before carving.",
      ]),
      notes: "Perfect as-is. A household staple.",
      rating: 5,
      last_made: "1 week ago",
    },
  ];

  const seedMessages = [
    {
      recipeName: "Ukrainian Borscht",
      messages: [
        { role: "user", content: "Made the borscht again. It was a bit flat — missing something." },
        { role: "assistant", content: "Flatness in borscht usually means it needs acid to wake everything up. Try adding a tablespoon of apple cider vinegar right at the end, off the heat. It doesn't make it taste sour — it just lifts all the other flavors and makes the beet colour pop too. Want me to update the recipe?" },
        { role: "user", content: "Yes! Just tried it. That's exactly what it needed." },
        { role: "assistant", content: "Perfect. I've added it to the recipe as a final step — noted as version 3. That little bit of acid at the end is a classic Eastern European technique. Your borscht is dialled in now. ✦" },
      ],
    },
    {
      recipeName: "Blueberry Muffins",
      messages: [
        { role: "user", content: "Made the blueberry muffins. They were too dense." },
        { role: "assistant", content: "Dense muffins usually come from one of three things: overmixing the batter (gluten develops and tightens), too much liquid weighing things down, or not enough leavening lift. Did you fold until just combined, or mix until smooth? And was your baking powder fresh?" },
        { role: "user", content: "I think I may have overmixed. The batter was very smooth." },
        { role: "assistant", content: "That's almost certainly it. Muffin batter should look lumpy and a bit rough — that's correct. The moment it's smooth, you've overdeveloped the gluten and the texture will be dense and tough. Next time, stop folding when you still see a few streaks of flour. Also consider swapping 2 tbsp of milk for plain yogurt — the acidity tenderizes the crumb. Want me to update the recipe?" },
      ],
    },
  ];

  for (const recipe of seedRecipes) {
    const result = insert.run(recipe);
    const recipeId = result.lastInsertRowid;
    const msgs = seedMessages.find((s) => s.recipeName === recipe.name);
    if (msgs) {
      for (const msg of msgs.messages) {
        insertMsg.run(recipeId, msg.role, msg.content);
      }
    }
  }
  console.log("Database seeded with sample recipes.");
}

// ── Middleware ────────────────────────────────────────────────────────────────
app.use(cors());
app.use(express.json());

// ── Helpers ───────────────────────────────────────────────────────────────────
function parseRecipe(row) {
  return {
    ...row,
    tags: JSON.parse(row.tags),
    ingredients: JSON.parse(row.ingredients),
    steps: JSON.parse(row.steps),
  };
}

function getMessages(recipeId) {
  return db
    .prepare("SELECT role, content FROM messages WHERE recipe_id = ? ORDER BY created_at ASC")
    .all(recipeId);
}

// ── Routes ────────────────────────────────────────────────────────────────────

// GET /api/recipes
app.get("/api/recipes", (req, res) => {
  const rows = db.prepare("SELECT * FROM recipes ORDER BY updated_at DESC").all();
  res.json(rows.map(parseRecipe));
});

// GET /api/recipes/:id
app.get("/api/recipes/:id", (req, res) => {
  const row = db.prepare("SELECT * FROM recipes WHERE id = ?").get(req.params.id);
  if (!row) return res.status(404).json({ error: "Not found" });
  res.json({ ...parseRecipe(row), history: getMessages(row.id) });
});

// POST /api/recipes  — create (manual or AI-generated)
app.post("/api/recipes", async (req, res) => {
  const { mode, input } = req.body;

  if (mode === "manual") {
    // Direct create with provided fields
    const { name, emoji, tags, ingredients, steps, notes } = req.body;
    const result = db.prepare(`
      INSERT INTO recipes (name, emoji, tags, ingredients, steps, notes)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      name, emoji || "🍽️",
      JSON.stringify(tags || []),
      JSON.stringify(ingredients || []),
      JSON.stringify(steps || []),
      notes || ""
    );
    const row = db.prepare("SELECT * FROM recipes WHERE id = ?").get(result.lastInsertRowid);
    return res.json({ ...parseRecipe(row), history: [] });
  }

  // AI-generated
  const prompt = mode === "describe"
    ? `The user wants to create a new recipe. They described it as: "${input}". Generate a complete recipe.`
    : `Parse and clean up this recipe the user pasted:\n\n${input}`;

  try {
    const text = await callAI({
      spanName: "ai.recipe_create",
      system: `You generate structured recipes. Always respond ONLY with valid JSON (no markdown fences):
{
  "name": "Recipe Name",
  "emoji": "🍽️",
  "tags": ["tag1", "tag2"],
  "ingredients": ["ingredient 1", "ingredient 2"],
  "steps": ["Step 1.", "Step 2."],
  "notes": "Any notes or empty string"
}`,
      messages: [{ role: "user", content: prompt }],
    });
    const clean = text.replace(/```json|```/g, "").trim();
    const parsed = JSON.parse(clean);

    const result = db.prepare(`
      INSERT INTO recipes (name, emoji, tags, ingredients, steps, notes)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      parsed.name || "New Recipe",
      parsed.emoji || "🍽️",
      JSON.stringify(parsed.tags || []),
      JSON.stringify(parsed.ingredients || []),
      JSON.stringify(parsed.steps || []),
      parsed.notes || ""
    );

    const row = db.prepare("SELECT * FROM recipes WHERE id = ?").get(result.lastInsertRowid);
    res.json({ ...parseRecipe(row), history: [] });
  } catch (err) {
    console.error("AI recipe creation failed:", err);
    res.status(500).json({ error: "Failed to generate recipe" });
  }
});

// PATCH /api/recipes/:id  — update recipe fields
app.patch("/api/recipes/:id", (req, res) => {
  const { name, emoji, tags, ingredients, steps, notes, version, rating, last_made } = req.body;
  const row = db.prepare("SELECT * FROM recipes WHERE id = ?").get(req.params.id);
  if (!row) return res.status(404).json({ error: "Not found" });

  db.prepare(`
    UPDATE recipes SET
      name        = COALESCE(?, name),
      emoji       = COALESCE(?, emoji),
      tags        = COALESCE(?, tags),
      ingredients = COALESCE(?, ingredients),
      steps       = COALESCE(?, steps),
      notes       = COALESCE(?, notes),
      version     = COALESCE(?, version),
      rating      = COALESCE(?, rating),
      last_made   = COALESCE(?, last_made),
      updated_at  = datetime('now')
    WHERE id = ?
  `).run(
    name ?? null,
    emoji ?? null,
    tags ? JSON.stringify(tags) : null,
    ingredients ? JSON.stringify(ingredients) : null,
    steps ? JSON.stringify(steps) : null,
    notes ?? null,
    version ?? null,
    rating ?? null,
    last_made ?? null,
    req.params.id
  );

  const updated = db.prepare("SELECT * FROM recipes WHERE id = ?").get(req.params.id);
  res.json({ ...parseRecipe(updated), history: getMessages(updated.id) });
});

// DELETE /api/recipes/:id
app.delete("/api/recipes/:id", (req, res) => {
  db.prepare("DELETE FROM recipes WHERE id = ?").run(req.params.id);
  res.json({ ok: true });
});

// GET /api/recipes/:id/messages
app.get("/api/recipes/:id/messages", (req, res) => {
  res.json(getMessages(req.params.id));
});

// POST /api/recipes/:id/chat  — send a message, get AI reply, optionally update recipe
app.post("/api/recipes/:id/chat", async (req, res) => {
  const { content } = req.body;
  const row = db.prepare("SELECT * FROM recipes WHERE id = ?").get(req.params.id);
  if (!row) return res.status(404).json({ error: "Not found" });

  const recipe = parseRecipe(row);
  const history = getMessages(row.id);

  // Save user message
  db.prepare("INSERT INTO messages (recipe_id, role, content) VALUES (?, ?, ?)").run(
    row.id, "user", content
  );

  const systemPrompt = `You are a warm, knowledgeable cooking companion helping the user develop and refine their personal recipe collection.

Current recipe: "${recipe.name}"
Current version: v${recipe.version}

Ingredients:
${recipe.ingredients.map((i) => `- ${i}`).join("\n")}

Steps:
${recipe.steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}

Notes: ${recipe.notes || "none"}

Your role:
- Listen when the user reports how a cook went ("it was too dense", "needed more salt")
- Diagnose what likely went wrong with genuine culinary knowledge
- Suggest specific, actionable changes to the recipe
- When you suggest a change, ask if they want to update the recipe
- If they confirm, reply with a JSON block at the end of your message in this exact format:
  [RECIPE_UPDATE]{"ingredients": [...], "steps": [...], "notes": "...", "version": ${recipe.version + 1}}[/RECIPE_UPDATE]
- Keep responses concise and conversational — like a friend who really knows food`;

  try {
    const raw = await callAI({
      spanName: "ai.chat",
      recipeId: row.id,
      system: systemPrompt,
      messages: [
        ...history.map((m) => ({ role: m.role, content: m.content })),
        { role: "user", content },
      ],
    });

    // Parse optional recipe update
    let displayText = raw;
    let recipeUpdate = null;
    const updateMatch = raw.match(/\[RECIPE_UPDATE\]([\s\S]*?)\[\/RECIPE_UPDATE\]/);
    if (updateMatch) {
      try {
        recipeUpdate = JSON.parse(updateMatch[1]);
        displayText = raw.replace(/\[RECIPE_UPDATE\][\s\S]*?\[\/RECIPE_UPDATE\]/, "").trim();
      } catch (_) {}
    }

    // Save assistant message
    db.prepare("INSERT INTO messages (recipe_id, role, content) VALUES (?, ?, ?)").run(
      row.id, "assistant", displayText
    );

    // Apply recipe update if present
    if (recipeUpdate) {
      db.prepare(`
        UPDATE recipes SET
          ingredients = ?,
          steps       = ?,
          notes       = ?,
          version     = ?,
          updated_at  = datetime('now')
        WHERE id = ?
      `).run(
        JSON.stringify(recipeUpdate.ingredients || recipe.ingredients),
        JSON.stringify(recipeUpdate.steps || recipe.steps),
        recipeUpdate.notes || recipe.notes,
        recipeUpdate.version || recipe.version + 1,
        row.id
      );
    }

    const updatedRow = db.prepare("SELECT * FROM recipes WHERE id = ?").get(row.id);
    res.json({
      message: { role: "assistant", content: displayText },
      recipe: recipeUpdate ? { ...parseRecipe(updatedRow), history: getMessages(row.id) } : null,
    });
  } catch (err) {
    console.error("Chat failed:", err);
    // Still save a fallback message
    db.prepare("INSERT INTO messages (recipe_id, role, content) VALUES (?, ?, ?)").run(
      row.id, "assistant", "Something went wrong. Please try again."
    );
    res.status(500).json({ error: "Chat failed" });
  }
});

// ── Metrics endpoint (Prometheus scrape) ─────────────────────────────────────
app.get("/metrics", async (req, res) => {
  try {
    const { register } = require("@opentelemetry/exporter-prometheus");
    res.set("Content-Type", register.contentType);
    res.end(await register.metrics());
  } catch (_) {
    // Prometheus exporter not configured — return minimal health metrics
    const uptime = process.uptime();
    res.set("Content-Type", "text/plain");
    res.send([
      "# HELP process_uptime_seconds Process uptime in seconds",
      "# TYPE process_uptime_seconds gauge",
      `process_uptime_seconds ${uptime.toFixed(2)}`,
      "# HELP ai_provider_info AI provider configuration",
      "# TYPE ai_provider_info gauge",
      `ai_provider_info{provider="${process.env.AI_PROVIDER || "anthropic"}",model="${process.env.AI_PROVIDER === "ollama" ? process.env.OLLAMA_MODEL || "qwen3.5:cloud" : process.env.ANTHROPIC_MODEL || "claude-sonnet-4-20250514"}"} 1`,
    ].join("\n") + "\n");
  }
});

// ── Health check ──────────────────────────────────────────────────────────────
app.get("/health", (req, res) => res.json({ ok: true }));

app.listen(PORT, () => {
  console.log(`Mise en Place API running on port ${PORT}`);
  console.log(`Database: ${DB_PATH}`);
});
