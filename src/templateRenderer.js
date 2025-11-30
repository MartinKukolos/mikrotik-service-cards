import { readFile, writeFile, mkdir } from "fs/promises";
import { dirname } from "path";
import Handlebars from "handlebars";

/**
 * Compiles a Handlebars template and writes the rendered Markdown to disk.
 */
export async function renderTemplate(templatePath, outputPath, data) {
  const templateSource = await readFile(templatePath, "utf8");
  const template = Handlebars.compile(templateSource, { noEscape: true });
  const rendered = template(data);
  await mkdir(dirname(outputPath), { recursive: true }).catch(() => {});
  await writeFile(outputPath, rendered, "utf8");
  return outputPath;
}
