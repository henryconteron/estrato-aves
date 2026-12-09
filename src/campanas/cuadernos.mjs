// Keep the storage keys used by installed notebooks and the per-account IndexedDB names.
export function bookKey(campaign) {
  return campaign.id + ':' + campaign.account;
}

export function displayName(campaign) {
  return campaign.name.replace(/^Estrato Aves - /, '').trim() || campaign.name;
}

export function campaignRegistry(base, storage, locks) {
  const key = 'estrato-aves:campanas:' + base.pathname;
  const activeKey = key + ':activa';
  const validId = /^[\w-]{10,150}$/;

  function list() {
    try {
      const campaigns = JSON.parse(storage.getItem(key));
      return Array.isArray(campaigns) ? campaigns.filter(item => typeof item?.name === 'string' &&
        typeof item.id === 'string' && validId.test(item.id) &&
        typeof item.account === 'string' && validId.test(item.account)) : [];
    } catch { return []; }
  }

  function save(campaign) {
    function merge() {
      const campaigns = list();
      const index = campaigns.findIndex(item => bookKey(item) === bookKey(campaign));
      if (index < 0) campaigns.push(campaign);
      else campaigns[index] = campaign;
      storage.setItem(key, JSON.stringify(campaigns));
    }
    return locks ? locks.request(key, merge) : merge();
  }

  return {
    key, list, save,
    active: () => list().find(item => bookKey(item) === storage.getItem(activeKey)),
    activate(id) {
      if (id) storage.setItem(activeKey, id);
      else storage.removeItem(activeKey);
    },
  };
}
