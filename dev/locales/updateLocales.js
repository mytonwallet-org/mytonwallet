const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const { i18nDir } = require('./config');
const { getLangPackSources } = require('./langPackSources');

const inputFilePath = path.resolve(__dirname, 'input.yaml');

function updateYamlFiles() {
  try {
    const inputContent = fs.readFileSync(inputFilePath, 'utf8');
    const inputData = yaml.load(inputContent);

    for (const lang in inputData) {
      const basePath = path.join(i18nDir, `${lang}.yaml`);
      const sources = fs.existsSync(basePath) ? getLangPackSources(i18nDir, lang) : [basePath];
      const existingBySource = sources.map((filePath) => (
        fs.existsSync(filePath) ? yaml.load(fs.readFileSync(filePath, 'utf8')) || {} : {}
      ));

      // A key stays in the part of the pack that has it, and a new one goes to the main file
      const touched = new Set();
      Object.entries(inputData[lang]).forEach(([key, value]) => {
        const index = Math.max(0, existingBySource.findIndex((data) => Object.hasOwn(data, key)));
        existingBySource[index] = { ...existingBySource[index], [key]: value };
        touched.add(index);
      });

      touched.forEach((index) => writeYaml(sources[index], existingBySource[index]));
    }

    console.log('All YAML files have been updated.');
  } catch (error) {
    console.error('Error updating YAML files:', error);
  }
}

function writeYaml(yamlFilePath, data) {
  const updatedYaml = yaml.dump(data, {
    noRefs: true,
    indent: 2,
    lineWidth: -1,
    quotingType: '"',
  });
  fs.writeFileSync(yamlFilePath, updatedYaml, 'utf8');

  console.log(`Updated: ${yamlFilePath}`);
}

updateYamlFiles();
