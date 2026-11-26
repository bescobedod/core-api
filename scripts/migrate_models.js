const { sequelize } = require('../configuration/db');
const path = require('path');

const modelPath = process.argv[2];
const alter = process.argv.includes('--alter');

async function main() {
    try {
        if (!modelPath) {
            throw new Error('Please provide a model path.');
        }

        // Register model
        require(path.resolve(process.cwd(), modelPath));

        // Connect to database
        await sequelize.authenticate();

        console.log('Connected:', sequelize.getDialect());

        // Create schemas if necessary
        const schemas = [
            ...new Set(
                Object.values(sequelize.models)
                    .map(model => model.options.schema)
                    .filter(Boolean)
            )
        ];

        for (const schema of schemas) {
            if (sequelize.getDialect() === 'mssql') {
                await sequelize.query(`
                    IF NOT EXISTS (
                        SELECT 1 FROM sys.schemas WHERE name = N'${schema}'
                    )
                    EXEC('CREATE SCHEMA [${schema}]')
                `);
            }

            if (sequelize.getDialect() === 'postgres') {
                await sequelize.query(
                    `CREATE SCHEMA IF NOT EXISTS "${schema}"`
                );
            }
        }

        // Run migration
        await sequelize.sync({ alter });

        console.log('Migration completed successfully!');

        Object.values(sequelize.models).forEach(model => {
            console.log(`Table: ${model.options.schema || 'dbo'}.${model.tableName}`);
        });

    } catch (error) {
        console.error('Migration failed:', error);

        process.exitCode = 1;

    } finally {
        await sequelize.close();
    }
}

main();