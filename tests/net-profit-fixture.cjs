'use strict';

function loadApp(){
  process.env.NODE_ENV='test';
  delete process.env.STRICT_SESSION_IDENTITY;
  return require('../server');
}

module.exports={loadApp};
