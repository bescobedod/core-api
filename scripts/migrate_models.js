const path = require('path');

const modelPath = process.argv[2];
const alter = process.argv.includes('--alter');

async function main() {
    let sequelize;

    try {
        if (!modelPath) {
            throw new Error('Please provide a model path.');
        }

        const model = require(path.resolve(process.cwd(), modelPath));
        sequelize = model.sequelize;

        await sequelize.authenticate();
        console.log('Connected:', sequelize.getDialect());
        console.log('Database:', sequelize.getDatabaseName());
        console.log('Table:', model.getTableName().toString());
        console.log(`Starting migration (alter: ${alter})`);

        await model.sync({ alter, logging: console.log });

        console.log('Migration completed successfully!');
    } catch (error) {
        console.error('Migration failed:', error);
        process.exitCode = 1;
    } finally {
        await sequelize?.close();
    }
}

main();