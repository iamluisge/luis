export const areaCodes = ["809", "829", "849"] as const;

// Debe coincidir con la lista de la tabla "customers" en Supabase.
export const provinces = [
  "Azua", "Baoruco", "Barahona", "Dajabón", "Distrito Nacional", "Duarte",
  "El Seibo", "Elías Piña", "Espaillat", "Hato Mayor", "Hermanas Mirabal",
  "Independencia", "La Altagracia", "La Romana", "La Vega",
  "María Trinidad Sánchez", "Monseñor Nouel", "Monte Cristi", "Monte Plata",
  "Pedernales", "Peravia", "Puerto Plata", "Samaná", "San Cristóbal",
  "San José de Ocoa", "San Juan", "San Pedro de Macorís", "Sánchez Ramírez",
  "Santiago", "Santiago Rodríguez", "Santo Domingo", "Valverde",
] as const;

// Municipios y distritos municipales oficiales (división territorial de 2021,
// datos de humdata.org). Verón - Punta Cana se separa en tres zonas y se agrega La Cumbre.
// La ruta de cada zona se elige en el panel, en Rutas.
export const zones: Record<string, string[]> = {
  "Azua": ["Amiama Gómez", "Azua", "Barreras", "Barro Arriba", "Clavellina", "Doña Emma Balaguer Viuda Vallejo", "El Rosario", "Estebanía", "Ganadero", "Guayabal", "Hato Nuevo Cortés", "La Siembra", "Las Barías - La Estancia", "Las Charcas", "Las Lagunas", "Las Lomas", "Las Yayas de Viajama", "Los Fríos", "Los Jovillos", "Los Toros", "Monte Bonito", "Padre Las Casas", "Palmar de Ocoa", "Peralta", "Proyecto 2-C", "Proyecto 4", "Pueblo Viejo", "Puerto Viejo", "Sabana Yegua", "Tábara Abajo", "Tábara Arriba", "Villarpando"],
  "Baoruco": ["Cabeza de Toro", "El Palmar", "El Salado", "Galván", "Las Clavellinas", "Los Ríos", "Mena", "Monserrate", "Neiba", "Santa Bárbara El 6", "Santana", "Tamayo", "Uvilla", "Villa Jaragua"],
  "Barahona": ["Arroyo Dulce", "Baoruco", "Barahona", "Cabral", "Canoa", "El Cachón", "El Peñón", "Enriquillo", "Fondo Negro", "Fundación", "Jaquimeyes", "La Ciénaga", "La Guázara", "Las Salinas", "Los Patos", "Palo Alto", "Paraíso", "Pescadería", "Polo", "Quita Coraza", "Vicente Noble", "Villa Central"],
  "Dajabón": ["Cañongo", "Capotillo", "Dajabón", "El Pino", "Loma de Cabrera", "Manuel Bueno", "Partido", "Restauración", "Santiago de la Cruz"],
  "Distrito Nacional": ["Santo Domingo de Guzmán (capital)"],
  "Duarte": ["Agua Santa del Yuna", "Arenoso", "Barraquito", "Castillo", "Cenoví", "Cristo Rey de Guaraguao", "El Aguacate", "Eugenio María de Hostos", "Jaya", "La Peña", "Las Coles", "Las Guáranas", "Las Taranas", "Pimentel", "Presidente Don Antonio Guzmán Fernández", "Sabana Grande", "San Francisco de Macorís", "Villa Riva"],
  "El Seibo": ["El Cedro", "El Seibo", "La Gina", "Miches", "Pedro Sánchez", "San Francisco-Vicentillo", "Santa Lucía"],
  "Elías Piña": ["Bánica", "Comendador", "El Llano", "Guanito", "Guayabo", "Hondo Valle", "Juan Santiago", "Pedro Santana", "Rancho de la Guardia", "Río Limpio", "Sabana Cruz", "Sabana Higüero", "Sabana Larga"],
  "Espaillat": ["Canca La Reyna", "Cayetano Germosén", "El Higüerito", "Gaspar Hernández", "Jamao al Norte", "Joba Arriba", "José Contreras", "Juan López", "La Ortega", "Las Lagunas", "Moca", "Monte de la Jagua", "San Víctor", "Veragua", "Villa Magante"],
  "Hato Mayor": ["El Valle", "Elupina Cordero de las Cañitas", "Guayabo Dulce", "Hato Mayor", "Mata Palacio", "Sabana de la Mar", "Yerba Buena"],
  "Hermanas Mirabal": ["Blanco", "Jamao Afuera", "Salcedo", "Tenares", "Villa Tapia"],
  "Independencia": ["Batey 8", "Boca de Cachón", "Cristóbal", "Duvergé", "El Limón", "Guayabal", "Jimaní", "La Colonia", "La Descubierta", "Mella", "Postrer Río", "Vengan a Ver"],
  "La Altagracia": ["Bávaro", "Bayahíbe", "Boca de Yuma", "Higüey", "La Otra Banda", "Las Lagunas de Nisibón", "Punta Cana", "San Rafael del Yuma", "Verón"],
  "La Romana": ["Caleta", "Cumayasa", "Guaymate", "La Romana", "Villa Hermosa"],
  "La Vega": ["Buena Vista", "Constanza", "El Ranchito", "Jarabacoa", "Jima Abajo", "La Sabina", "La Vega", "Manabao", "Rincón", "Río Verde Arriba", "Tavera", "Tireo"],
  "María Trinidad Sánchez": ["Arroyo al Medio", "Arroyo Salado", "Cabrera", "El Factor", "El Pozo", "La Entrada", "Las Gordas", "Nagua", "Río San Juan", "San José de Matanzas"],
  "Monseñor Nouel": ["Arroyo Toro - Masipedro", "Bonao", "Jayaco", "Juan Adrián", "Juma Bejucal", "La Salvia - Los Quemados", "Maimón", "Piedra Blanca", "Sabana del Puerto", "Villa de Sonador"],
  "Monte Cristi": ["Cana Chapetón", "Castañuelas", "Guayubín", "Hatillo Palma", "Las Matas de Santa Cruz", "Monte Cristi", "Palo Verde", "Pepillo Salcedo (Manzanillo)", "Villa Elisa", "Villa Vásquez"],
  "Monte Plata": ["Bayaguana", "Boyá", "Chirino", "Don Juan", "Gonzalo", "Los Botados", "Majagual", "Mamá Tingó", "Monte Plata", "Peralvillo", "Sabana Grande de Boyá", "Yamasá"],
  "Pedernales": ["José Francisco Peña Gómez", "Juancho", "Oviedo", "Pedernales"],
  "Peravia": ["Baní", "Catalina", "El Carretón", "El Limonal", "Las Barías", "Matanzas", "Nizao", "Paya", "Pizarrete", "Sabana Buey", "Santana", "Villa Fundación", "Villa Sombrero"],
  "Puerto Plata": ["Altamira", "Belloso", "Cabarete", "El Estrecho de Luperón Omar Bross", "Estero Hondo", "Gualete", "Guananico", "Imbert", "La Cumbre", "La Isabela", "La Jaiba", "Los Hidalgos", "Luperón", "Maimón", "Navas", "Puerto Plata", "Río Grande", "Sabaneta de Yásica", "Sosúa", "Villa Isabela", "Villa Montellano", "Yásica Arriba"],
  "Samaná": ["Arroyo Barril", "El Limón", "Las Galeras", "Las Terrenas", "Samaná", "Sánchez"],
  "San Cristóbal": ["Bajos de Haina", "Cambita El Pueblecito", "Cambita Garabitos", "El Carril", "Hato Damas", "La Cuchilla", "Los Cacaos", "Medina", "Sabana Grande de Palenque", "San Cristóbal", "San Gregorio de Nigua", "San José del Puerto", "Villa Altagracia", "Yaguate"],
  "San José de Ocoa": ["El Naranjal", "El Pinar", "La Ciénaga", "Nizao - Las Auyamas", "Rancho Arriba", "Sabana Larga", "San José de Ocoa"],
  "San Juan": ["Arroyo Cano", "Batista", "Bohechío", "Carrera de Yeguas", "Derrumbadero", "El Cercado", "El Rosario", "Guanito", "Hato del Padre", "Jínova", "Jorjillo", "Juan de Herrera", "La Jagua", "Las Charcas de María Nova", "Las Maguanas-Hato Nuevo", "Las Matas de Farfán", "Las Zanjas", "Matayaya", "Pedro Corto", "Sabana Alta", "Sabaneta", "San Juan", "Vallejuelo", "Yaque"],
  "San Pedro de Macorís": ["Consuelo", "El Puerto", "Gautier", "Guayacanes", "Los Llanos", "Quisqueya", "Ramón Santana", "San Pedro de Macorís"],
  "Sánchez Ramírez": ["Angelina", "Caballero", "Cevicos", "Comedero Arriba", "Cotuí", "Fantino", "Hernando Alonzo", "La Bija", "La Cueva", "La Mata", "Platanal", "Quita Sueño"],
  "Santiago": ["Baitoa", "Bisonó (Navarrete)", "Canabacoa", "Canca La Piedra", "El Caimito", "El Limón", "El Rubio", "Guayabal", "Hato del Yaque", "Jánico", "Juncalito", "La Canela", "La Cuesta", "La Cumbre", "Las Palomas", "Las Placetas", "Licey al Medio", "Palmar Arriba", "Pedro García", "Puñal", "Sabana Iglesia", "San Francisco de Jacagua", "San José de las Matas", "Santiago", "Tamboril", "Villa González"],
  "Santiago Rodríguez": ["Monción", "San Ignacio de Sabaneta", "Villa Los Almácigos"],
  "Santo Domingo": ["Boca Chica", "Hato Viejo", "La Caleta", "La Cuaba", "La Guáyiga", "La Victoria", "Los Alcarrizos", "Palmarejo-Villa Linda", "Pantoja", "Pedro Brand", "San Antonio de Guerra", "San Luis", "Santo Domingo Este", "Santo Domingo Norte", "Santo Domingo Oeste"],
  "Valverde": ["Amina", "Boca de Mao", "Cruce de Guayacanes", "Esperanza", "Guatapanal", "Jaibón", "Jaibón (Pueblo Nuevo)", "Jicomé", "La Caya", "Laguna Salada", "Maizal", "Mao", "Paradero"],
};

export type CustomerForm = {
  firstName: string;
  lastName: string;
  areaCode: string;
  phoneNumber: string;
  province: string;
  municipality: string;
  sector: string;
  address: string;
};

export const emptyCustomer: CustomerForm = {
  firstName: "", lastName: "", areaCode: "", phoneNumber: "", province: "", municipality: "", sector: "", address: "",
};

export function customerPhone({ areaCode, phoneNumber }: CustomerForm) {
  const phone = `${areaCode}${phoneNumber}`;
  return /^(809|829|849)\d{7}$/.test(phone) ? phone : null;
}

export function formatPhone(phone: string) {
  return phone.replace(/^(\d{3})(\d{3})(\d{4})$/, "$1-$2-$3");
}
