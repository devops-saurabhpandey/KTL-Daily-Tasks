const fs = require("node:fs");
const vm = require("node:vm");
const html = fs.readFileSync("public/index.html", "utf8");
const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)]
  .map(match => match[1].trim()).filter(Boolean);
if (!scripts.length) throw new Error("No inline JavaScript found in public/index.html");
for (let index = 0; index < scripts.length; index += 1) {
  new vm.Script(scripts[index], { filename: "public/index.html:inline-script-" + (index + 1) });
}
console.log("Validated " + scripts.length + " inline browser script(s).");
