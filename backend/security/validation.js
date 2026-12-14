const Ajv = require('ajv/dist/2020');
const taskSchema = require('../../shared/schemas/task.schema.json');
const jobSchema = require('../../shared/schemas/job.schema.json');
const providerConfigSchema = require('../../shared/schemas/provider-config.schema.json');
const candidateSchema = require('../../shared/schemas/candidate.schema.json');
const researchPlanSchema = require('../../shared/schemas/research-plan.schema.json');
const factCheckSchema = require('../../shared/schemas/fact-check.schema.json');
const debateSchema = require('../../shared/schemas/debate.schema.json');
const evaluationOutputSchema = require('../../shared/schemas/evaluation-output.schema.json');
const buildSpecSchema = require('../../shared/schemas/build-spec.schema.json');

const ajv = new Ajv({ allErrors: true, strict: false });
const validators = {
  task: ajv.compile(taskSchema),
  job: ajv.compile(jobSchema),
  providerConfig: ajv.compile(providerConfigSchema),
  candidate: ajv.compile(candidateSchema),
  researchPlan: ajv.compile(researchPlanSchema),
  factCheck: ajv.compile(factCheckSchema),
  debate: ajv.compile(debateSchema),
  evaluationOutput: ajv.compile(evaluationOutputSchema),
  buildSpec: ajv.compile(buildSpecSchema)
};

function validate(name, value) {
  const valid = validators[name](value);
  return {
    valid,
    errors: valid ? [] : validators[name].errors.map(error => `${error.instancePath || '/'} ${error.message}`)
  };
}

module.exports = { validate };
