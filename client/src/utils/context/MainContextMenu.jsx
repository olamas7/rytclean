import React, { createContext, useCallback, useContext, useState, useEffect } from 'react';
import PropTypes from 'prop-types';
import { getPermissions } from '../../routes/checkAuth/getPermissions';

export const MainContext = createContext();

export const MainProvider = ({ children }) => {
  const [access, setAccess] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    try {
      const data = await getPermissions();
      if (!data || (data.menuAccess !== null && !Array.isArray(data.menuAccess))) throw new Error('Unable to load menu access.');
      setAccess(data);
      setError('');
    } catch (err) {
      setAccess(null);
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    refresh();
  }, [refresh]);

  return (
    <MainContext.Provider
      value={{
        permissions: access?.permissions || [],
        userId: access?.user_id,
        role: access?.role,
        menuAccess: access ? access.menuAccess : [],
        loading,
        error,
        refresh
      }}
    >
      {children}
    </MainContext.Provider>
  );
};
MainProvider.propTypes = { children: PropTypes.node.isRequired };

export const useMainContext = () => useContext(MainContext);
