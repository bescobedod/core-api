const { sequelizeInit } = require('../configuration/db');
const path = require('path');

const modelPath = process.argv[2];
const alter = process.argv.includes('--alter');

const getTable = model => `${model.options.schema || 'dbo'}.${model.tableName}`;

async function main() {
    let sequelize;
    let currentTable = null;

    try {
        if (!modelPath) {
            throw new Error('Please provide a model path.');
        }

        sequelize = await sequelizeInit('NOMINA');

        // Register model
        require(path.resolve(process.cwd(), modelPath));

        // Connect to database
        await sequelize.authenticate();
        console.log('Connected:', sequelize.getDialect());
        console.log('Database:', sequelize.getDatabaseName());

        const models = Object.values(sequelize.models);

        if (models.length === 0) {
            throw new Error('No models registered on the NOMINA connection.');
        }

        // Log each table being migrated
        console.log(`Models found: ${models.length}`);

        models.forEach(model => {
            console.log(` - ${model.name} -> ${getTable(model)}`);

            model.addHook('beforeSync', () => {
                currentTable = getTable(model);
                console.log(`Migrating: ${currentTable}...`);
            });

            model.addHook('afterSync', () => {
                console.log(`Done: ${getTable(model)}`);
            });
        });

        // Create schemas if necessary
        const schemas = [
            ...new Set(models.map(model => model.options.schema).filter(Boolean))
        ];

        for (const schema of schemas) {
            console.log(`Checking schema: ${schema}`);

            if (sequelize.getDialect() === 'mssql') {
                await sequelize.query(`
                    IF NOT EXISTS (
                        SELECT 1 FROM sys.schemas WHERE name = N'${schema}'
                    )
                    EXEC('CREATE SCHEMA [${schema}]')
                `);
            }

            if (sequelize.getDialect() === 'postgres') {
                await sequelize.query(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
            }
        }

        // Run migration
        console.log(`Starting migration (alter: ${alter})`);
        await sequelize.sync({ alter });

        console.log('Migration completed successfully!');
    } catch (error) {
        if (currentTable) {
            console.error(`Error while migrating: ${currentTable}`);
        }

        console.error('Migration failed:', error);
        process.exitCode = 1;
    } finally {
        await sequelize?.close();
    }
}

main();