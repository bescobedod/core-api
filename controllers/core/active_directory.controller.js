const { llamarApi } = require('../../services/activeDirectory');

ACTIVED_URL = process.env.ACTIVED_URL;

async function getUsers(req, res)  {
    try {        
        const r = await llamarApi(ACTIVED_URL);
        res.status(r.status).json(await r.json());
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
}


async function getManager(req, res){
    const user = req.user.email_office; 
    try{
        const r = await llamarApi(`${ACTIVED_URL}/${user}/manager`);
        res.status(r.status).json(await r.json());
    }catch(e){
        res.status(500).json({error: e.message});

    }
}

async function getEmployees(req, res){
    const user = req.user.mail;
    console.log("aaaa"+user)
    try{
        const r = await llamarApi(`${ACTIVED_URL}/${user}/directReports`);
        res.status(r.status).json(await r.json());
    }catch(e){
        rest.status(500).json({error: e.message});

    }
}

async function fetchManager(email) {
    const r = await llamarApi(`${ACTIVED_URL}/${email}/manager`);

    if (!r.ok) {
        throw new Error('Error getting manager');
    }

    return await r.json();
}


module.exports ={getUsers,getManager,getEmployees,fetchManager}

